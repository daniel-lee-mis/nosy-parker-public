import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createStore} from '../lib/store.mjs';
import {migrateLocalProjects,PROJECTS_MIGRATION} from '../lib/project-migration.mjs';
import {translate,translationCoverage} from '../lib/translations.mjs';
import {UI_KEYS} from '../lib/ui-keys.mjs';
import {EXAMPLE_BANK,isUneditedStarter} from '../lib/feedback-examples.mjs';
import {localizeExample} from '../lib/localized-examples.mjs';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {migrateCloudProjects} from '../lib/cloud-runtime.mjs';
import {studentSnapshot} from '../lib/cloud-snapshot.mjs';
const courseId='demo-design-lab';
const project=extra=>({courseId,title:'프로젝트 원문 English 中文',audience:'원문 대상',solution:'원문 해결안',question:'원문 질문',requestId:randomUUID(),...extra});
function fixture(t){const s=createStore(':memory:');t.after(()=>s.close());const get=id=>{const u=s.session(s.login(id).token);if(u.role==='student')s.saveStudentNumber(u,{studentNumber:id==='student-0'?'202600001':'202600002'});return u;};return{s,owner:get('student-0'),writer:get('student-1')};}

test('one student can create multiple projects and update each independently; other owners cannot edit',t=>{
 const{s,owner,writer}=fixture(t),a=s.mutate(owner,'save-project',project()),b=s.mutate(owner,'save-project',project({title:'Second project'}));
 assert.notEqual(a.projectId,b.projectId);assert.equal(s.snapshot(owner,courseId).myProjects.length,3);
 const update=project({projectId:b.projectId,baseVersion:1,changelog:'Update only the second project'});assert.equal(s.mutate(owner,'save-project',update).version,2);
 assert.equal(s.snapshot(owner,courseId,a.projectId).detail.version,1);assert.equal(s.snapshot(owner,courseId,b.projectId).detail.version,2);
 assert.throws(()=>s.mutate(writer,'save-project',project({projectId:b.projectId,baseVersion:2,changelog:'unauthorized'})),e=>e.status===403);
 assert.equal(s.snapshot(writer,courseId).myProjects.length,1);
});

test('legacy SQLite uniqueness migration preserves project IDs, versions, feedback, likes and foreign keys',t=>{
 const{s,owner}=fixture(t);const before={projects:s.all('SELECT * FROM projects ORDER BY id'),versions:s.all('SELECT * FROM versions ORDER BY id'),feedback:s.all('SELECT * FROM feedbacks ORDER BY id')};
 const legacy=s.one("SELECT sql FROM sqlite_schema WHERE name='projects' AND type='table'").sql.replace(/^CREATE TABLE projects/, 'CREATE TABLE projects_old').replace(/\)$/,',UNIQUE(course_id,owner_id))');
 s.db.exec(`PRAGMA foreign_keys=OFF;BEGIN;${legacy};INSERT INTO projects_old SELECT * FROM projects;DROP TABLE projects;ALTER TABLE projects_old RENAME TO projects;COMMIT;PRAGMA foreign_keys=ON;`);
 s.run('DELETE FROM schema_migrations WHERE id=?',PROJECTS_MIGRATION);migrateLocalProjects(s.db);
 assert.deepEqual(s.all('SELECT * FROM projects ORDER BY id'),before.projects);assert.deepEqual(s.all('SELECT * FROM versions ORDER BY id'),before.versions);assert.deepEqual(s.all('SELECT * FROM feedbacks ORDER BY id'),before.feedback);assert.deepEqual(s.all('PRAGMA foreign_key_check'),[]);
 s.mutate(owner,'save-project',project());assert.equal(s.snapshot(owner,courseId).myProjects.length,2);migrateLocalProjects(s.db);assert.equal(s.snapshot(owner,courseId).myProjects.length,2);
});

test('PostgreSQL migration removes only owner uniqueness and preserves independent project histories',async()=>{
 const db=new PGlite();try{
  await db.exec('CREATE SCHEMA course_workspace;SET search_path TO course_workspace,public');const s=await createRemoteStore(postgresDriver(db),{seed:true});
  await db.exec('ALTER TABLE profiles ADD COLUMN mail_default BIGINT NOT NULL DEFAULT 1;ALTER TABLE projects ADD CONSTRAINT legacy_single_project UNIQUE(course_id,owner_id)');await migrateCloudProjects(db);
  const owner=await s.session((await s.login('student-0')).token);await s.saveStudentNumber(owner,{studentNumber:'202600001'});
  const p=await s.mutate(owner,'save-project',project());await s.mutate(owner,'save-project',project({projectId:p.projectId,baseVersion:1,changelog:'Second project version 2'}));
  const fast=await studentSnapshot(db,owner,courseId,p.projectId);assert.equal(fast.myProjects.length,2);assert.equal(fast.detail.version,2);assert.equal((await s.snapshot(owner,courseId,'project-0')).detail.version,1);
  await assert.rejects(s.run("INSERT INTO versions(id,project_id,version,title,audience,solution,question,created_at) VALUES('bad',?,1,'x','x','x','x',0)",p.projectId),e=>e.code==='23505');
  await migrateCloudProjects(db);assert.equal((await s.all('SELECT * FROM projects')).length,7);
 }finally{await db.close();}
});

test('journey counts feedback and replies across all of the owner’s projects',t=>{
 const{s,owner,writer}=fixture(t);const p=s.mutate(owner,'save-project',project());const saved=s.mutate(writer,'feedback',{courseId,projectId:p.projectId,version:1,tag:'기타',content:'두 번째 프로젝트에서도 실제 사용자와 작은 실험을 먼저 진행해보면 좋겠습니다. 이유를 함께 확인해 주세요.',requestId:randomUUID()});
 s.mutate(owner,'feedback',{courseId,projectId:p.projectId,version:1,parentId:saved.feedbackId,content:'두 번째 프로젝트의 답변입니다.',requestId:randomUUID()});
 s.mutate(owner,'save-project',project({projectId:p.projectId,baseVersion:1,changelog:'기존 피드백을 참고한 새 버전입니다.'}));
 const dashboard=s.snapshot(owner,courseId), j=dashboard.journey;
 assert.equal(j.received,2);assert.equal(j.answered,1);
 const second=dashboard.myProjects.find(entry=>entry.id===p.projectId);
 assert.equal(second.feedbackCount,0);
 assert.equal(second.receivedFeedbackCount,1);
 const peerDashboard=s.snapshot(writer,courseId);
 assert.ok(!peerDashboard.myProjects.some(entry=>entry.id===p.projectId));
 assert.equal(peerDashboard.projects.find(entry=>entry.id===p.projectId).receivedFeedbackCount,undefined);
});

test('all UI source strings have English and Chinese translations, and unknown user content stays unchanged',()=>{
 assert.deepEqual(translationCoverage(),[]);for(const key of UI_KEYS)for(const lang of ['en','zh'])assert.ok(!/[가-힣]/.test(translate(key,lang)),`${lang}: ${key}`);
 assert.equal(translate('새 프로젝트 등록','en'),'New project');assert.equal(translate('내 프로젝트','zh'),'我的项目');
 assert.equal(translate('v3 업데이트를 공개했어요!','en'),'Version 3 published!');
 assert.equal(translate('내용은 2~100자로 입력해 주세요.','zh'),'内容须为 2～100 个字符。');
 const original='내가 쓴 프로젝트 내용 English 中文';assert.equal(translate(original,'en'),original);
});

test('each non-Korean category has 100 concrete examples and untranslated starters cannot be submitted',()=>{
 for(const lang of ['en','zh'])for(const [tag,items]of Object.entries(EXAMPLE_BANK)){
  const localized=items.map(e=>localizeExample(e,lang));assert.equal(new Set(localized.map(e=>e.content)).size,100);
  assert.ok(localized.every(e=>!/[가-힣]/.test(e.content+e.starter)&&isUneditedStarter(e.starter)));
 }
});

test('language preference is self-only; mail keeps original content, individual recipient and selected language',t=>{
 const{s,owner,writer}=fixture(t);for(const lang of ['en','zh']){
  s.saveLanguage(owner,lang);assert.equal(s.snapshot(owner,courseId).me.language,lang);assert.equal(s.snapshot(writer,courseId).me.language,'ko');
  const f=s.mutate(writer,'feedback',{courseId,projectId:'project-0',version:1,tag:'아이디어 제안',content:'원문 그대로 보존합니다. English 中文. 작은 사용자 실험을 먼저 진행해보면 좋겠습니다.',requestId:randomUUID()});s.run('UPDATE notifications SET due_at=0');s.run('DELETE FROM mail_windows');
  const batch=s.claimDigest(owner.id,courseId);assert.ok(batch.payload.subject.includes(lang==='en'?'new feedback':'新反馈'));assert.ok(batch.payload.text.includes('원문 그대로 보존합니다. English 中文.'));assert.equal(batch.payload.to,owner.email);assert.ok(!batch.payload.text.includes(writer.email));assert.ok(batch.payload.text.includes(`#feedback-${f.feedbackId}`));s.completeMail(batch.ids,s.reserveMail().id,'preview');
 }
 assert.throws(()=>s.saveLanguage(owner,'bad'),e=>e.status===400);
});
