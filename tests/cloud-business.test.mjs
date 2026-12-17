import {demoInvite} from './demo-invite.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {deliver} from '../lib/mail.mjs';
import {cloudConfigured} from '../lib/cloud-runtime.mjs';

test('cloud authentication requires an explicit administrator email',()=>{
 const config={
  PGHOST:'db.example.test',PGPASSWORD:'test-only',PGUSER:'test',
  SUPABASE_URL:'https://auth.example.test',SUPABASE_PUBLISHABLE_KEY:'test-only',
  APP_ORIGIN:'https://projects.example.test'
 };
 const keys=[...Object.keys(config),'ADMIN_EMAIL'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 try{
  Object.assign(process.env,config);
  delete process.env.ADMIN_EMAIL;
  assert.equal(cloudConfigured(),false);
  process.env.ADMIN_EMAIL='  ';
  assert.equal(cloudConfigured(),false);
  process.env.ADMIN_EMAIL='admin@example.test';
  assert.equal(cloudConfigured(),true);
 }finally{
  for(const key of keys){
   if(previous[key]===undefined)delete process.env[key];
   else process.env[key]=previous[key];
  }
 }
});

test('PostgreSQL preserves privacy, idempotency, versions, likes and moderation business rules',async()=>{
 const db=new PGlite();await db.exec('CREATE SCHEMA course_workspace;SET search_path TO course_workspace,public');
 try{
  const s=await createRemoteStore(postgresDriver(db),{seed:true});
  const user=async id=>{const session=await s.login(id),u=await s.session(session.token);if(u.role==='student')await s.saveStudentNumber(u,{studentNumber:`2026${String(Number(id.split('-')[1])+1).padStart(5,'0')}`});return u;};
  const owner=await user('student-0'),writer=await user('student-1'),professor=await user('professor'),courseId='demo-design-lab';
  assert.equal((await s.snapshot(owner,courseId)).projects.length,6);
  const payload={courseId,projectId:'project-0',version:1,tag:'기타',content:'같은 수업 학생들부터 소규모로 시작하고, 모임 전에 과목과 목표를 한 줄씩 나누면 기대가 달라 생기는 불편을 줄일 수 있을 것 같습니다.',requestId:randomUUID()};
  const saved=await s.mutate(writer,'feedback',payload);assert.equal((await s.mutate(writer,'feedback',payload)).feedbackId,saved.feedbackId);
  await s.mutate(writer,'like',{courseId,projectId:'project-0',liked:true});await s.mutate(writer,'like',{courseId,projectId:'project-0',liked:true});assert.equal((await s.snapshot(owner,courseId)).myProject.likes,1);
  await s.mutate(owner,'feedback',{...payload,content:'좋은 관점 고마워요!',parentId:saved.feedbackId,requestId:randomUUID()});
  const nickname=(await s.member(writer,courseId)).nickname;
  const activity=await s.studentActivity(professor,courseId);
  assert.equal(activity.find(row=>row.nickname===nickname).feedbackCount,2);
  assert.ok(activity.some(row=>row.projects.some(project=>project.id==='project-0')));
  assert.equal((await s.feedbackByNickname(professor,courseId,nickname,true)).length,2);
  await assert.rejects(()=>s.studentActivity(writer,courseId),e=>e.status===403);
  assert.deepEqual((await s.commentReport(professor,courseId)).find(row=>row.nickname===nickname),{nickname,count:2});
  assert.deepEqual(await s.commentReport(writer,courseId),await s.commentReport(professor,courseId));
  const ownerNickname=(await s.member(owner,courseId)).nickname;
  assert.deepEqual((await s.commentReport(writer,courseId)).find(row=>row.nickname===ownerNickname),{nickname:ownerNickname,count:0});
  assert.equal((await s.snapshot(owner,courseId)).journey.answered,1);
  await s.mutate(owner,'review',{courseId,feedbackId:saved.feedbackId,review:'keep',reason:'이번에는 기존 안을 먼저 실험해볼게요.'});assert.equal((await s.snapshot(owner,courseId)).journey.grew,true);
  const updated=await s.mutate(owner,'save-project',{courseId,projectId:'project-0',baseVersion:1,title:'개선된 스터디',audience:'같은 수업 학생',solution:'소규모 실험',question:'더 나아질 부분',changelog:'의견을 검토해 범위를 좁혔어요.',feedbackIds:[saved.feedbackId],requestId:randomUUID()});assert.equal(updated.version,2);
  const detail=(await s.snapshot(writer,courseId,'project-0',1)).detail;assert.equal(detail.selectedVersion,2);assert.equal(detail.feedbacks.find(f=>f.id===saved.feedbackId).linkedVersions[0],2);assert.equal(detail.ownerStudentNumber,undefined);
  const managed=(await s.snapshot(professor,courseId)).admin.projects.find(p=>p.id==='project-0');
  assert.equal(managed.ownerNickname,ownerNickname);
  assert.equal(managed.feedbackCount,2);
  const publicCard=(await s.snapshot(writer,courseId)).projects.find(p=>p.id==='project-0');
  assert.equal(publicCard.ownerNickname,undefined);
  assert.equal(publicCard.feedbackCount,0);
  const report=await s.mutate(owner,'report',{courseId,projectId:'project-0',feedbackId:saved.feedbackId,reason:'검토해 주세요.'});
  await deliver(s,report.notificationId);assert.equal((await s.one('SELECT status FROM notifications WHERE id=?',report.notificationId)).status,'preview');assert.equal((await s.snapshot(writer,courseId,'project-0')).detail.feedbacks.find(f=>f.id===saved.feedbackId).hidden,true);
  await s.mutate(professor,'resolve-report',{courseId,reportId:report.reportId,disposition:'restore'});assert.equal((await s.snapshot(writer,courseId,'project-0')).detail.feedbacks.find(f=>f.id===saved.feedbackId).hidden,false);
  const opened=await s.createCourse(professor,{name:'새 강의',term:'2026-2'});await s.join(writer,opened.inviteCode);assert.equal((await s.roster(professor,opened.courseId))[0].studentNumber,'202600002');
  await assert.rejects(()=>s.mutate(professor,'spotlight',{courseId,projectId:'project-0'}),e=>e.status===404);
  assert.ok(!Object.hasOwn((await s.snapshot(writer,courseId)).course,'spotlight'));
 }finally{await db.close();}
});
test('production PostgreSQL schema starts without demo accounts or student data',async()=>{const db=new PGlite();try{await db.exec('CREATE SCHEMA course_workspace;SET search_path TO course_workspace,public');const s=await createRemoteStore(postgresDriver(db),{seed:false});assert.equal((await s.one('SELECT count(*) n FROM profiles')).n,0);assert.equal((await s.one('SELECT count(*) n FROM courses')).n,0);assert.deepEqual((await s.snapshot(null)).accounts,[]);}finally{await db.close();}});

test('PostgreSQL supports private roster, course controls, support receipts and digest cooldown',async()=>{
 const db=new PGlite();try{
  await db.exec('CREATE SCHEMA course_workspace;SET search_path TO course_workspace,public');const s=await createRemoteStore(postgresDriver(db),{seed:true});
  const get=async id=>{const u=await s.session((await s.login(id)).token);if(u.role==='student')await s.saveStudentNumber(u,{studentNumber:`20260000${Number(id.split('-')[1])+1}`});return u;};const owner=await get('student-0'),writer=await get('student-1'),professor=await get('professor'),courseId='demo-design-lab';
  assert.deepEqual((await s.snapshot(professor,courseId)).admin.students,[]);assert.ok((await s.roster(professor,courseId)).find(x=>x.id===owner.id).studentNumber);
  await s.join(writer,await demoInvite(s, 'demo-idea-lab'));assert.doesNotMatch((await s.snapshot(writer,'demo-idea-lab')).me.nickname,/-[a-f0-9]{6}$/);
  const body={courseId,category:'bug',content:'피드백 입력칸을 이동했을 때 작성하던 문장이 사라지는지 확인해 주세요.',requestId:randomUUID()};const support=await s.mutate(writer,'support',body);await deliver(s,support.notificationId);assert.equal((await s.snapshot(professor,courseId)).admin.supportMessages.length,1);assert.equal((await s.supportIdentity(professor,{courseId,supportId:support.supportId})).email,writer.email);
  const f=await s.mutate(writer,'feedback',{courseId,projectId:'project-0',version:1,tag:'기타',content:'기능을 더하기 전에 사용자가 현재 이 문제를 어떻게 해결하는지 직접 물어보면 비교할 수 있을 것 같습니다.',requestId:randomUUID()});await s.run('UPDATE notifications SET due_at=0 WHERE feedback_id=?',f.feedbackId);assert.equal((await s.digestRecipients()).length,1);const batch=await s.claimDigest(owner.id,courseId);assert.equal(batch.ids.length,1);assert.equal(await s.claimDigest(owner.id,courseId),null);
  const initialInvite = await demoInvite(s, courseId);
  await s.mutate(professor,'manage-student',{courseId,studentId:writer.id,disposition:'suspend',reason:'일시 정지 검증'});await assert.rejects(()=>s.snapshot(writer,courseId),e=>e.status===403);await assert.rejects(()=>s.join(writer,initialInvite),e=>e.status===403);assert.ok(await s.snapshot(writer,'demo-idea-lab'));await s.mutate(professor,'manage-student',{courseId,studentId:writer.id,disposition:'restore',reason:'정지 해제 검증'});assert.ok(await s.snapshot(writer,courseId));
 }finally{await db.close();}
});
