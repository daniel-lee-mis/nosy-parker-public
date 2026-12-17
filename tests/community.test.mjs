import {demoInvite} from './demo-invite.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createStore} from '../lib/store.mjs';
import {EXAMPLE_BANK,randomExample,isUneditedStarter} from '../lib/feedback-examples.mjs';
import {friendlyNickname} from '../lib/nicknames.mjs';
import {deliver} from '../lib/mail.mjs';
import {migrateMailInterval} from '../lib/community.mjs';
const courseId='demo-design-lab';
function fixture(t){const s=createStore(':memory:');t.after(()=>s.close());const get=id=>{const u=s.session(s.login(id).token);if(u.role==='student')s.saveStudentNumber(u,{studentNumber:`20260000${Number(id.split('-')[1])+1}`});return u;};return{s,owner:get('student-0'),writer:get('student-1'),professor:get('professor')};}
const feedback=()=>({courseId,projectId:'project-0',version:1,tag:'기타',content:'가입 전에 결과를 먼저 보여주고 알림이 필요할 때만 가입하게 하면 첫 이용의 부담을 줄일 수 있을 것 같습니다.',requestId:randomUUID()});
test('each category has 100 distinct concrete examples and a non-repeating next draw',()=>{for(const[tag,bank]of Object.entries(EXAMPLE_BANK)){assert.equal(bank.length,100);assert.equal(new Set(bank.map(x=>x.content)).size,100);assert.equal(new Set(bank.map(x=>x.context)).size,25);assert.equal(new Set(bank.map(x=>x.tip)).size,100);const next=randomExample(tag,bank[0].id);assert.notEqual(next.id,bank[0].id);assert.equal(isUneditedStarter(next.starter),true);}});
test('nicknames are friendly phrases, unique within a course and have no code suffix',()=>{const used=[];for(let i=0;i<500;i++){const name=friendlyNickname(used);assert.doesNotMatch(name,/-[a-z0-9]+$/);used.push(name);}assert.equal(new Set(used).size,500);});
test('roster is excluded from the initial snapshot and fetched only by the course owner',t=>{const{s,owner,professor}=fixture(t);assert.deepEqual(s.snapshot(professor,courseId).admin.students,[]);assert.ok(s.snapshot(professor,courseId).admin.studentCount>0);assert.equal(s.roster(professor,courseId).find(x=>x.id===owner.id).studentNumber,'202600001');assert.throws(()=>s.roster(owner,courseId),e=>e.status===403);});
test('suspension and removal block existing sessions and invite rejoin but retain work and other courses',t=>{const{s,owner,professor}=fixture(t);s.join(owner,demoInvite(s, 'demo-idea-lab'));s.mutate(professor,'manage-student',{courseId,studentId:owner.id,disposition:'suspend',reason:'시험용 처리 사유'});assert.throws(()=>s.snapshot(owner,courseId),e=>e.status===403);assert.throws(()=>s.join(owner,demoInvite(s, 'demo-design-lab')),e=>e.status===403);assert.equal(s.snapshot(owner,'demo-idea-lab').course.id,'demo-idea-lab');assert.ok(s.one('SELECT 1 FROM projects WHERE owner_id=?',owner.id));s.mutate(professor,'manage-student',{courseId,studentId:owner.id,disposition:'restore',reason:'시험용 재개 사유'});assert.ok(s.snapshot(owner,courseId).myProject);s.mutate(professor,'manage-student',{courseId,studentId:owner.id,disposition:'remove',reason:'시험용 강의 탈퇴'});assert.throws(()=>s.mutate(owner,'like',{courseId,projectId:'project-1',liked:true}),e=>e.status===403);assert.throws(()=>s.join(owner,demoInvite(s, 'demo-design-lab')),e=>e.status===403);assert.throws(()=>s.mutate(professor,'manage-student',{courseId,studentId:professor.id,disposition:'remove',reason:'자기 계정'}),e=>e.status===404);});
test('support is private, idempotent and queues an independent teacher receipt',async t=>{const{s,writer,professor}=fixture(t);s.mutate(writer,'notification-setting',{courseId,enabled:false});const body={courseId,category:'bug',content:'모바일에서 이전 버전 탭을 누르면 본문이 바뀌지 않습니다. 크롬에서 세 번 확인했습니다.',requestId:randomUUID()};const result=s.mutate(writer,'support',body,'https://service.example');assert.equal(s.mutate(writer,'support',body).supportId,result.supportId);assert.equal(s.snapshot(writer,courseId).admin,undefined);const inbox=s.snapshot(professor,courseId).admin.supportMessages;assert.equal(inbox.length,1);assert.equal(inbox[0].content,body.content);assert.equal(s.supportIdentity(professor,{courseId,supportId:result.supportId}).email,writer.email);assert.throws(()=>s.supportIdentity(writer,{courseId,supportId:result.supportId}),e=>e.status===403);const n=s.one('SELECT * FROM notifications WHERE id=?',result.notificationId);assert.equal(JSON.parse(n.payload).to,'reports@example.test');await deliver(s,n.id);assert.equal(s.one('SELECT status FROM notifications WHERE id=?',n.id).status,'preview');s.mutate(professor,'resolve-support',{courseId,supportId:result.supportId,status:'resolved'});assert.equal(s.snapshot(professor,courseId).admin.supportMessages[0].status,'resolved');});
test('teacher email recipient is validated on server and cannot be changed by the request',async t=>{const{s,writer,professor}=fixture(t);const body={courseId,studentId:writer.id,subject:'프로젝트 안내',content:'오늘 받은 의견을 확인하고 다음 계획을 정리해 주세요.',to:'attacker@example.test',requestId:randomUUID()};const r=s.mutate(professor,'teacher-mail',body);assert.equal(s.mutate(professor,'teacher-mail',body).notificationId,r.notificationId);assert.equal(JSON.parse(s.one('SELECT payload FROM notifications WHERE id=?',r.notificationId).payload).to,writer.email);assert.throws(()=>s.mutate(writer,'teacher-mail',body),e=>e.status===403);await deliver(s,r.notificationId);assert.equal(s.one('SELECT status FROM notifications WHERE id=?',r.notificationId).status,'preview');});
test('feedback digest waits one minute and enforces a one-minute cooldown without duplicate claims',t=>{const{s,owner,writer}=fixture(t);const a=s.mutate(writer,'feedback',feedback());const n=s.one('SELECT * FROM notifications WHERE feedback_id=?',a.feedbackId),due=n.due_at;assert.ok(Math.abs(due-(n.created_at+60000))<=10);assert.equal(s.digestRecipients(due-1).length,0);assert.equal(s.claimDigest(owner.id,courseId,due-1),null);const b=s.mutate(writer,'feedback',feedback());assert.equal(s.digestRecipients(due).length,1);const batch=s.claimDigest(owner.id,courseId,due);assert.equal(batch.ids.length,2);assert.match(batch.payload.subject,/2개/);assert.ok(batch.payload.text.includes(`#feedback-${a.feedbackId}`));assert.ok(batch.payload.text.includes(`#feedback-${b.feedbackId}`));assert.equal(s.claimDigest(owner.id,courseId,due+1),null);s.mutate(writer,'feedback',feedback());assert.equal(s.digestRecipients(due+59999).length,0);assert.equal(s.digestRecipients(due+60000).length,1);assert.equal(s.claimDigest(owner.id,courseId,due+60000).ids.length,1);});
test('one-time migration shortens existing pending feedback and old cooldowns without resending sent mail',t=>{const{s,owner,writer}=fixture(t),r=s.mutate(writer,'feedback',feedback()),n=s.one('SELECT * FROM notifications WHERE feedback_id=?',r.feedbackId),lastSent=Date.now()-10000;s.run('UPDATE notifications SET due_at=created_at+1800000 WHERE id=?',n.id);s.run('INSERT INTO mail_windows VALUES(?,?,?)',owner.id,courseId,lastSent+1800000);s.run("DELETE FROM schema_migrations WHERE id='20261117-one-minute-mail'");migrateMailInterval(s.db);assert.equal(s.one('SELECT due_at FROM notifications WHERE id=?',n.id).due_at,n.created_at+60000);assert.equal(s.one('SELECT next_at FROM mail_windows').next_at,lastSent+60000);migrateMailInterval(s.db);assert.equal(s.one('SELECT next_at FROM mail_windows').next_at,lastSent+60000);});
test('opt-out and hidden feedback cancel unsent digest items; untouched starter cannot be submitted',t=>{const{s,owner,writer,professor}=fixture(t),now=Date.now();const r=s.mutate(writer,'feedback',feedback());s.run('UPDATE notifications SET due_at=0');s.mutate(professor,'moderate',{courseId,projectId:'project-0',feedbackId:r.feedbackId,hidden:true,reason:'검토'});assert.equal(s.claimDigest(owner.id,courseId,now),null);s.mutate(writer,'feedback',feedback());s.mutate(owner,'notification-setting',{courseId,enabled:false});assert.equal(s.claimDigest(owner.id,courseId,now+3600000),null);assert.throws(()=>s.mutate(writer,'feedback',{...feedback(),content:EXAMPLE_BANK['기타'][0].starter}),e=>e.status===400);});

test('resolving support clears only its unsent mail and preserves accepted records',t=>{
 const {s,writer,professor}=fixture(t);
 const submit=category=>s.mutate(writer,'support',{courseId,category,content:'기록 확인용 문의입니다. 화면에 새 알림이 보이지 않습니다.',requestId:randomUUID()});
 const resolve=item=>s.mutate(professor,'resolve-support',{courseId,supportId:item.supportId,status:'resolved'});
 const note=item=>({...s.one('SELECT status,payload FROM notifications WHERE id=?',item.notificationId)});
 const other=submit('bug'),before=note(other);
 for(const status of ['pending','failed','provider_accepted']){
  const item=submit('suggestion');
  s.run('UPDATE notifications SET status=? WHERE id=?',status,item.notificationId);
  const original=note(item);
  resolve(item);
  assert.deepEqual(note(item),status==='provider_accepted'?original:{status:'cancelled',payload:null});
  assert.ok(s.claimNotification(item.notificationId)===null);
  assert.deepEqual(note(other),before);
 }
 // A previously resolved ticket may have a queued notice from an older version.
 s.run("UPDATE support_messages SET status='resolved' WHERE id=?",other.supportId);
 assert.ok(s.claimNotification(other.notificationId)===null);
 assert.deepEqual(note(other),{status:'cancelled',payload:null});
});

test('comment report is class-only and returns nicknames and feedback counts without replies or memos',t=>{
 const {s,professor,owner,writer}=fixture(t);
 const saved=s.mutate(writer,'feedback',feedback());
 s.mutate(owner,'feedback',{...feedback(),parentId:saved.feedbackId,content:'의견 감사합니다.'});
 s.mutate(owner,'feedback',{...feedback(),content:'내 프로젝트 메모'});
 const removed=s.mutate(writer,'feedback',feedback());
 s.mutate(writer,'delete-feedback',{courseId,feedbackId:removed.feedbackId});
 const hidden=s.mutate(writer,'feedback',feedback());
 s.run('UPDATE feedbacks SET hidden=1 WHERE id=?',hidden.feedbackId);
 const second=s.createCourse(professor,{name:'다른 강의',term:'2026-2'});
 s.join(writer,second.inviteCode);
 const rows=s.commentReport(professor,courseId);
 const nickname=u=>s.member(u,courseId).nickname;
 assert.deepEqual({...rows.find(row=>row.nickname===nickname(writer))},{nickname:nickname(writer),count:2});
 assert.deepEqual({...rows.find(row=>row.nickname===nickname(owner))},{nickname:nickname(owner),count:0});
 assert.ok(rows.some(row=>row.count===0));
 assert.ok(rows.every(row=>Object.keys(row).sort().join(',')==='count,nickname'));
 assert.deepEqual(s.commentReport(professor,second.courseId).map(row=>({...row})),[{nickname:s.member(writer,second.courseId).nickname,count:0}]);
 assert.deepEqual(s.commentReport(writer,courseId),rows);
 assert.throws(()=>s.commentReport(owner,second.courseId),e=>e.status===403);
 s.mutate(professor,'manage-student',{courseId,studentId:writer.id,disposition:'suspend',reason:'검증'});
 assert.throws(()=>s.commentReport(writer,courseId),e=>e.status===403);
 assert.ok(!s.commentReport(professor,courseId).some(row=>row.nickname===rows[0].nickname));
});

test('student activity groups visible feedback and every owned project without returning account identifiers',t=>{
 const {s,professor,owner,writer}=fixture(t);
 const another=s.mutate(owner,'save-project',{
  courseId,requestId:randomUUID(),title:'두 번째 프로젝트',audience:'테스트 대상',solution:'테스트 해결책',question:'테스트 질문',feedbackIds:[]
 });
 s.mutate(writer,'feedback',feedback());
 s.mutate(writer,'feedback',{...feedback(),projectId:another.projectId});
 s.mutate(owner,'archive',{courseId,projectId:another.projectId,archived:true});
 s.mutate(professor,'manage-student',{courseId,studentId:writer.id,disposition:'suspend',reason:'검증'});
 const rows=s.studentActivity(professor,courseId);
 const ownerRow=rows.find(row=>row.nickname===s.member(owner,courseId).nickname);
 const writerRow=rows.find(row=>row.status==='suspended');
 assert.deepEqual(Object.keys(ownerRow).sort(),['feedbackCount','nickname','projects','status']);
 assert.equal(ownerRow.feedbackCount,0);
 const roster=s.roster(professor,courseId);
 assert.equal(roster.find(row=>row.id===owner.id).project_count,2);
 assert.equal(roster.find(row=>row.id===writer.id).feedback_count,2);
 assert.deepEqual(new Set(ownerRow.projects.map(p=>p.id)),new Set(['project-0',another.projectId]));
 assert.equal(ownerRow.projects.find(p=>p.id===another.projectId).archived,true);
 assert.equal(writerRow.feedbackCount,2);
 assert.equal(s.feedbackByNickname(professor,courseId,writerRow.nickname,true).length,2);
 assert.deepEqual(s.feedbackByNickname(owner,courseId,writerRow.nickname),[]);
 assert.throws(()=>s.feedbackByNickname(owner,courseId,writerRow.nickname,true),e=>e.status===403);
 assert.throws(()=>s.studentActivity(owner,courseId),e=>e.status===403);
 s.run("INSERT INTO profiles(id,email,role) VALUES('unassigned-prof','unassigned@example.test','admin')");
 s.run("INSERT INTO memberships(user_id,course_id,nickname) VALUES('unassigned-prof',?,'다른 교수')",courseId);
 const other={id:'unassigned-prof',role:'admin'};
 assert.throws(()=>s.studentActivity(other,courseId),e=>e.status===403);
 assert.throws(()=>s.feedbackByNickname(other,courseId,writerRow.nickname,true),e=>e.status===403);
});
