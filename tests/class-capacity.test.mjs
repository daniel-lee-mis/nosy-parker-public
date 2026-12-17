import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createStore,MAIL_FROM} from '../lib/store.mjs';
import {safeMailMessage} from '../lib/mail-content.mjs';
import {processMailJobs} from '../lib/mail-jobs.mjs';
import {sendClaimed,deliver} from '../lib/mail.mjs';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {studentSnapshot} from '../lib/cloud-snapshot.mjs';

import {classFixture} from './class-fixture.mjs';

test('50 recipients / 250 feedbacks drain in one tick with four bounded workers and isolated messages',async t=>{
 const{s,feedback}=classFixture();t.after(()=>s.close());
 for(let i=0;i<50;i++)for(let n=0;n<5;n++)feedback((i+n+1)%50,i,n);
 // A corrupt cached payload cannot add recipients, real identity or another user's content.
 s.run("UPDATE notifications SET due_at=0,payload=?",JSON.stringify({from:'attacker@example.test',to:'other@example.test',cc:'leak@example.test',bcc:'hidden@example.test',text:'INJECTED-PRIVATE-DATA'}));
 const captures=[];let active=0,peak=0;
 const send=async(payload,id)=>{
  active++;peak=Math.max(peak,active);const message=safeMailMessage(payload,MAIL_FROM);
  assert.equal(message.envelope.to.length,1);assert.equal(message.to,message.envelope.to[0]);assert.equal(message.from,MAIL_FROM);assert.equal(message.cc,undefined);assert.equal(message.bcc,undefined);
  const i=Number(message.to.match(/^learner(\d+)@/)[1]);
  assert.equal((payload.text.match(/PRIVATE-FOR-/g)||[]).length,5);
  assert.ok([...payload.text.matchAll(/PRIVATE-FOR-(\d+)/g)].every(m=>Number(m[1])===i));
  assert.ok(!payload.text.includes('@example.test'));assert.ok(!payload.text.includes('2026000'));assert.ok(!payload.text.includes('INJECTED'));
  captures.push({id,message});await new Promise(r=>setTimeout(r,10));active--;return{status:'provider_accepted',providerId:`capture-${id}`};
 };
 const result=await processMailJobs(s,{send});
 assert.equal(result.sent,50);assert.equal(result.groups,50);assert.equal(result.failed,0);assert.equal(result.deferred,0);assert.equal(peak,4);
 assert.equal(new Set(captures.map(c=>c.message.to)).size,50);
 assert.equal(s.one("SELECT count(*) n FROM notifications WHERE status='provider_accepted'").n,250);
 assert.equal(s.mailQuota().used,50);
 assert.equal((await processMailJobs(s,{send})).sent,0);
});

test('overlapping workers cannot send the same recipient batch twice',async t=>{
 const{s,feedback}=classFixture(10);t.after(()=>s.close());for(let i=0;i<10;i++)feedback((i+1)%10,i);s.run('UPDATE notifications SET due_at=0');
 const sent=[];const send=async(p,id)=>{sent.push(id);await new Promise(r=>setTimeout(r,3));return{status:'provider_accepted',providerId:id};};
 await Promise.all([processMailJobs(s,{send}),processMailJobs(s,{send})]);assert.equal(sent.length,10);assert.equal(new Set(sent).size,10);
});

test('rolling 24-hour budget holds queued mail, resumes automatically, and counts all mail types',async t=>{
 const{s,feedback}=classFixture(2);t.after(()=>s.close());const now=Date.now();
 for(let i=0;i<400;i++)s.run("INSERT INTO mail_attempts VALUES(?,?,'provider_accepted',?)",`previous-${i}`,now,now);
 feedback(1,0);s.run('UPDATE notifications SET due_at=0');let sent=0;
 const send=async()=>{sent++;return{status:'provider_accepted',providerId:'after-window'};};
 await processMailJobs(s,{send,now:()=>now+1});assert.equal(sent,0);assert.equal(s.one('SELECT status FROM notifications').status,'pending');assert.equal(s.reserveMail(now+1).allowed,false);
 await processMailJobs(s,{send,now:()=>now+86401001});assert.equal(sent,1);assert.equal(s.mailQuota(now+86401001).used,1);
});

test('definite temporary rejection is deferred; uncertain timeout is never automatically resent',async t=>{
 const{s,feedback}=classFixture(2);t.after(()=>s.close());feedback(1,0);s.run('UPDATE notifications SET due_at=0');let now=Date.now();
 const temporary=Object.assign(new Error('temporary'),{responseCode:451,deliveryState:'failed'});
 await processMailJobs(s,{send:async()=>{throw temporary;},now:()=>now});
 let n=s.one('SELECT * FROM notifications');assert.equal(n.status,'pending');assert.equal(n.attempts,1);assert.equal(n.due_at,now+60000);
 let called=0;await processMailJobs(s,{send:async()=>{called++;},now:()=>now+1});assert.equal(called,0);
 now+=60001;await processMailJobs(s,{send:async()=>{throw Object.assign(new Error('timeout'),{deliveryState:'unknown'});},now:()=>now});
 n=s.one('SELECT * FROM notifications');assert.equal(n.status,'unknown');
 await processMailJobs(s,{send:async()=>{called++;},now:()=>now+86400000});assert.equal(called,0);
});

test('a final retry cannot consume fresh feedback attempts or skip the recipient cooldown',async t=>{
 const {s,feedback}=classFixture(2);t.after(()=>s.close());
 const retry=feedback(1,0),fresh=[feedback(1,0,1),feedback(1,0,2)];
 const now=Date.now(),messages=[];
 s.run("UPDATE notifications SET due_at=?",now);
 s.run("UPDATE notifications SET attempts=3,due_at=? WHERE feedback_id=?",now-1,retry.feedbackId);
 const send=async payload=>{
  messages.push(payload.text);
  if(messages.length===1)throw Object.assign(new Error('temporary'),{responseCode:451,deliveryState:'failed'});
  return{status:'provider_accepted',providerId:'fresh'};
 };
 const state=item=>({...s.one('SELECT attempts,status FROM notifications WHERE feedback_id=?',item.feedbackId)});
 const tick=elapsed=>processMailJobs(s,{send,now:()=>now+elapsed});
 assert.equal((await tick(0)).failed,1);
 assert.deepEqual(state(retry),{attempts:4,status:'failed'});
 assert.ok(messages[0].includes(retry.feedbackId));
 for(const item of fresh){
  assert.deepEqual(state(item),{attempts:0,status:'pending'});
  assert.ok(!messages[0].includes(item.feedbackId));
 }
 await tick(59999);
 assert.equal(messages.length,1);
 assert.equal((await tick(60000)).sent,1);
 assert.equal(messages.length,2);
 assert.ok(!messages[1].includes(retry.feedbackId));
 for(const item of fresh){
  assert.deepEqual(state(item),{attempts:1,status:'provider_accepted'});
  assert.ok(messages[1].includes(item.feedbackId));
 }
});

test('a digest sends only successfully claimed rows and an empty claim keeps the window open',t=>{
 const {s,feedback,courseId}=classFixture(2);t.after(()=>s.close());
 const skipped=feedback(1,0);
 s.run("UPDATE notifications SET due_at=0,last_error='skip this claim'");
 // Simulate another worker winning a row after selection but before the claim.
 s.db.exec(`CREATE TRIGGER skip_claim BEFORE UPDATE OF status ON notifications
  WHEN NEW.status='processing' AND OLD.last_error='skip this claim' BEGIN SELECT RAISE(IGNORE); END;`);
 const now=Date.now();
 assert.equal(s.claimDigest('learner-0',courseId,now),null);
 assert.equal(s.one('SELECT count(*) n FROM mail_windows').n,0);
 const included=feedback(1,0,1);
 const batch=s.claimDigest('learner-0',courseId,now);
 assert.deepEqual(batch.ids,[s.one('SELECT id FROM notifications WHERE feedback_id=?',included.feedbackId).id]);
 assert.ok(batch.payload.text.includes(included.feedbackId));
 assert.ok(!batch.payload.text.includes(skipped.feedbackId));
 assert.equal(s.one('SELECT next_at FROM mail_windows').next_at,now+60000);
});

test('Gmail quota rejection pauses all sends for 24 hours without losing comments',async t=>{
 const{s,feedback}=classFixture(2);t.after(()=>s.close());feedback(1,0);s.run('UPDATE notifications SET due_at=0');const now=Date.now();
 await processMailJobs(s,{send:async()=>{throw Object.assign(new Error('quota'),{responseCode:550,quotaExceeded:true,deliveryState:'failed'});},now:()=>now});
 assert.equal(s.mailQuota(now).nextAt,now+86400000);assert.equal(s.one('SELECT count(*) n FROM feedbacks').n,1);assert.equal(s.one('SELECT status FROM notifications').status,'pending');
});

test('SMTP acceptance followed by DB failure never enters a safe-to-retry state',async t=>{
 const{s,feedback}=classFixture(2);t.after(()=>s.close());feedback(1,0);s.run('UPDATE notifications SET due_at=0');
 const batch=s.claimDigest('learner-0','capacity-class');const store=Object.assign({},s,{completeMail:async()=>{throw new Error('DB unavailable');}});
 await assert.rejects(sendClaimed(store,batch,{send:async()=>({status:'provider_accepted',providerId:'accepted'})}));
 assert.equal(s.one('SELECT status FROM notifications').status,'processing');assert.equal(s.claimDigest('learner-0','capacity-class'),null);
});

test('SMTP MIME has one To/envelope recipient and no Cc/Bcc/extra headers or attachments',async()=>{
 const {default:nodemailer}=await import('nodemailer');const transport=nodemailer.createTransport({streamTransport:true,buffer:true,newline:'unix'});
 const msg=safeMailMessage({to:'learner@example.test',subject:'새 피드백',text:'익명 닉네임: 친근한 여우',cc:'other@example.test',bcc:['third@example.test'],headers:{'X-Student-Number':'202600001'},envelope:{to:['leak@example.test']},attachments:[{path:'/secret'}]},MAIL_FROM);
 const out=await transport.sendMail(msg),headers=out.message.toString().split(/\r?\n\r?\n/)[0];
 assert.deepEqual(out.envelope.to,['learner@example.test']);assert.match(headers,/^To: learner@example.test$/m);assert.doesNotMatch(headers,/^(Cc|Bcc|X-Student-Number):/mi);assert.doesNotMatch(out.message.toString(),/other@example|third@example|leak@example|202600001/);
 for(const to of ['a@example.test,b@example.test','A <a@example.test>','a@example.test\r\nBcc: leak@example.test',['a@example.test']])assert.throws(()=>safeMailMessage({to,subject:'s',text:'t'},MAIL_FROM));
});

test('SMTP leaves pending feedback to the digest even when a manual attempt is requested',t=>{
 const {s,feedback,courseId}=classFixture(2);t.after(()=>s.close());feedback(1,0);
 const mode=process.env.MAIL_TRANSPORT;
 try{
  // Exercise the claim only. No provider is invoked.
  process.env.MAIL_TRANSPORT='smtp';
  const {id,due_at}=s.one('SELECT id,due_at FROM notifications');
  assert.equal(s.claimNotification(id),null);
  assert.equal(s.one('SELECT attempts FROM notifications').attempts,0);
  assert.deepEqual(s.claimDigest('learner-0',courseId,due_at).ids,[id]);
 }finally{
  if(mode===undefined)delete process.env.MAIL_TRANSPORT;else process.env.MAIL_TRANSPORT=mode;
 }
});

test('single notification retry also rebuilds feedback content and recipient from current records',async t=>{
 const{s,feedback}=classFixture(2);t.after(()=>s.close());feedback(1,0);const n=s.one('SELECT * FROM notifications');
 s.run('UPDATE notifications SET payload=? WHERE id=?',JSON.stringify({to:'leak@example.test',text:'INJECTED'}),n.id);
 let seen;await deliver(s,n.id,{send:async p=>{seen=p;return{status:'provider_accepted',providerId:'x'};}});
 assert.equal(seen.to,'learner0@example.test');assert.ok(seen.text.includes('PRIVATE-FOR-0'));assert.ok(!seen.text.includes('INJECTED'));
});

test('one-query PostgreSQL snapshot matches the reference and retains identity/hidden/course protections',async()=>{
 const db=new PGlite();try{
  await db.exec('CREATE SCHEMA course_workspace;SET search_path TO course_workspace,public');
  const s=await createRemoteStore(postgresDriver(db),{seed:true});await db.exec('ALTER TABLE profiles ADD COLUMN mail_default BIGINT NOT NULL DEFAULT 1');
  const users=[];for(const id of ['student-0','student-1','professor']){const u=await s.session((await s.login(id)).token);if(u.role==='student')await s.saveStudentNumber(u,{studentNumber:id==='student-0'?'202600001':'202600002'});users.push(u);}
  const [owner,writer,professor]=users;const course='demo-design-lab';
  const compare=async(user,project=null,version=null,history=false)=>{
   const reference=await s.snapshot(user,course,project,version,history);Object.assign(reference,{localMode:false,accounts:[],authReady:true,mailMode:'preview'});
   let queries=0;const client={query:(...a)=>{queries++;return db.query(...a);}};
   const fast=await studentSnapshot(client,user,course,project,version,history);assert.equal(queries,1);assert.deepEqual(fast,reference);
   assert.equal(fast.admin,undefined);assert.equal(fast.detail?.ownerEmail,undefined);assert.ok(!JSON.stringify(fast).includes('authorEmail'));return fast;
  };
  const ownerDashboard=await compare(owner,'project-0');await compare(writer,'project-0');
  assert.equal(ownerDashboard.myProjects.find(p=>p.id==='project-0').receivedFeedbackCount,1);
  await s.mutate(owner,'feedback',{courseId:course,projectId:'project-0',version:1,parentId:'welcome-feedback',content:'답변입니다.',requestId:randomUUID()});await compare(writer,'project-0');
  await s.mutate(professor,'moderate',{courseId:course,projectId:'project-0',feedbackId:'welcome-feedback',hidden:true,reason:'검토'});const masked=await compare(writer,'project-0');assert.ok(masked.detail.feedbacks.every(f=>!f.content.includes('답변입니다.')));
  await assert.rejects(studentSnapshot(db,writer,'demo-idea-lab',null,null),e=>e.status===403);
  await s.mutate(professor,'manage-student',{courseId:course,studentId:writer.id,operation:'suspend'}).catch(()=>{});
  await s.run("UPDATE memberships SET status='suspended' WHERE user_id=? AND course_id=?",writer.id,course);
  await assert.rejects(studentSnapshot(db,writer,course,'project-0'),e=>e.status===403);
 }finally{await db.close();}
});
