import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createRemoteStore} from '../lib/cloud-domain/store.mjs';
import {attemptCourseJoin} from '../lib/cloud-runtime.mjs';
import {studentSnapshot} from '../lib/cloud-snapshot.mjs';
import {listFacilitatorMail, studentMailBody} from '../lib/facilitator-mail.mjs';
import {postgresDriver} from '../lib/postgres-driver.mjs';
import {createStore} from '../lib/store.mjs';

const staffA = {id:'faculty-a', email:'faculty-a@example.test', role:'admin'};
const staffB = {id:'faculty-b', email:'faculty-b@example.test', role:'admin'};
const onlyA = {id:'learner-a', email:'learner-a@example.test', role:'student', number:'200000001'};
const onlyB = {id:'learner-b', email:'learner-b@example.test', role:'student', number:'200000002'};
const both = {id:'learner-shared', email:'learner-shared@example.test', role:'student', number:'200000003'};
const newcomer = {id:'learner-new', email:'learner-new@example.test', role:'student', number:'200000004'};
const rejects = (work,status) => assert.rejects(async () => work(), {status});

test('PostgreSQL commits failed join attempts before returning the rejection',async t=>{
  const {db,a}=await fixture(t,'PostgreSQL');
  const attempt=code=>db.transaction(async tx=>{
    const store=await createRemoteStore(postgresDriver(tx,{externalTransaction:true}),{initialize:false});
    return attemptCourseJoin(store,newcomer,code);
  });
  for(let n=0;n<5;n++)assert.equal((await attempt('INVALID-INVITE')).error?.status,400);
  assert.equal((await attempt(a.inviteCode)).error?.status,429);
  const count=await db.query('SELECT count FROM rate_limits WHERE bucket=$1',[newcomer.id+':join']);
  assert.equal(Number(count.rows[0]?.count),5);
});

async function fixture(t, engine) {
  const db = engine==='PostgreSQL' ? new PGlite() : null;
  if (db) t.after(() => db.close());
  const store = db ? await createRemoteStore(postgresDriver(db)) : createStore(':memory:', {seed:false});
  if (!db) t.after(() => store.close());
  if (db) await db.exec('ALTER TABLE profiles ADD COLUMN IF NOT EXISTS mail_default BIGINT NOT NULL DEFAULT 1');
  for (const profile of [staffA,staffB,onlyA,onlyB,both,newcomer]) {
    await store.run('INSERT INTO profiles(id,email,role,student_number) VALUES(?,?,?,?)',
      profile.id,profile.email,profile.role,profile.number??null);
  }
  const a = await store.createCourse(staffA,{name:'테스트 A 강의',term:'2027학년도 1학기'});
  const b = await store.createCourse(staffB,{name:'테스트 B 강의',term:'2027학년도 1학기'});
  return {store,db,a,b};
}

async function createProject(store,student,courseId,title) {
  const created = await store.mutate(student,'save-project',{
    courseId,title,audience:'테스트 프로젝트 대상',solution:'테스트 프로젝트 해결 방법',
    question:'테스트 프로젝트 질문',requestId:randomUUID(),
  });
  return created.projectId;
}

for (const engine of ['SQLite','PostgreSQL']) {
  test(`${engine} keeps room data and staff tools scoped to the selected course`, async t => {
    const {store,db,a,b} = await fixture(t,engine);
    const courseA = a.courseId, courseB = b.courseId;
    assert.notEqual(a.inviteCode,b.inviteCode);
    assert.equal((await store.join(onlyA,a.inviteCode)).courseId,courseA);
    assert.equal((await store.join(onlyB,b.inviteCode)).courseId,courseB);
    await store.join(both,a.inviteCode);
    await store.join(both,b.inviteCode);

    // Nicknames can be distinct per enrolled course and reused by another account in another course.
    await store.run('UPDATE memberships SET nickname=? WHERE user_id=? AND course_id=?','공유 닉네임',both.id,courseA);
    await store.run('UPDATE memberships SET nickname=? WHERE user_id=? AND course_id=?','별도 닉네임',both.id,courseB);
    await store.run('UPDATE memberships SET nickname=? WHERE user_id=? AND course_id=?','공유 닉네임',onlyB.id,courseB);
    const projectA = await createProject(store,onlyA,courseA,'A 강의 전용 프로젝트');
    const projectB = await createProject(store,onlyB,courseB,'B 강의 전용 프로젝트');
    for (const [courseId,projectId,marker] of [[courseA,projectA,'A 강의'],[courseB,projectB,'B 강의']]) {
      await store.mutate(both,'feedback',{
        courseId,projectId,version:1,tag:'기타',content:`${marker}의 수강생만 읽을 수 있어야 하는 테스트 피드백입니다.`,requestId:randomUUID(),
      });
    }

    const snapshots = [(student,course,project) => store.snapshot(student,course,project)];
    if (db) snapshots.push((student,course,project) => studentSnapshot(db,student,course,project));
    for (const snapshot of snapshots) {
      const learnerA = await snapshot(onlyA,courseA);
      assert.deepEqual(learnerA.courses.map(course => course.id),[courseA]);
      assert.deepEqual(learnerA.projects.map(project => project.id),[projectA]);
      assert.equal(learnerA.admin,undefined);
      assert.equal(learnerA.course.invite_code,undefined);
      assert.equal(learnerA.course.inviteCode,undefined);
      await rejects(() => snapshot(onlyA,courseB),403);
      const sharedA = await snapshot(both,courseA,projectA);
      assert.equal(sharedA.me.nickname,'공유 닉네임');
      assert.equal(sharedA.detail.feedbacks[0].nickname,'공유 닉네임');
      assert.deepEqual(sharedA.activities.map(feedback => feedback.projectId),[projectA]);
      const sharedB = await snapshot(both,courseB,projectB);
      assert.equal(sharedB.me.nickname,'별도 닉네임');
      assert.equal(sharedB.detail.feedbacks[0].nickname,'별도 닉네임');
      assert.deepEqual(sharedB.activities.map(feedback => feedback.projectId),[projectB]);
    }

    // The nickname lookup only affects the selected room, even for an overlapping membership.
    assert.deepEqual((await store.feedbackByNickname(both,courseA,'공유 닉네임')).map(row=>row.project_id),[projectA]);
    assert.deepEqual(await store.feedbackByNickname(both,courseB,'공유 닉네임'),[]);
    assert.deepEqual((await store.feedbackByNickname(both,courseB,'별도 닉네임')).map(row=>row.project_id),[projectB]);
    await rejects(() => store.feedbackByNickname(onlyA,courseB,'별도 닉네임'),403);

    // Staff visibility is bounded by course ownership and data still needs the selected course.
    const rosterA = await store.roster(staffA,courseA);
    assert.deepEqual(rosterA.map(row => row.email).sort(),[onlyA.email,both.email].sort());
    await rejects(() => store.roster(onlyA,courseA),403);
    await rejects(() => store.roster(staffA,courseB),403);
    await store.replaceOfficialRoster(staffA,courseA,[{studentNumber:onlyA.number,name:'검증 A',department:'테스트학과'}]);
    await store.replaceOfficialRoster(staffB,courseB,[{studentNumber:onlyB.number,name:'검증 B',department:'테스트학과'}]);
    const activity = await store.officialActivityExport(staffA,courseA);
    assert.equal(activity.rows.length,1);
    assert.equal(activity.rows[0].name,'검증 A');
    await rejects(() => store.officialActivityExport(staffA,courseB),403);

    const notificationsA = (await listFacilitatorMail(store,staffA,{courseId:courseA,channel:'student'})).rows;
    const notificationsB = (await listFacilitatorMail(store,staffB,{courseId:courseB,channel:'student'})).rows;
    assert.deepEqual(notificationsA.map(row => row.recipient_email),[onlyA.email]);
    assert.deepEqual(notificationsB.map(row => row.recipient_email),[onlyB.email]);
    await rejects(() => listFacilitatorMail(store,staffA,{courseId:courseB,channel:'student'}),403);
    await rejects(() => studentMailBody(store,staffA,{courseId:courseA,studentId:onlyA.id,notificationId:notificationsB[0].id}),404);

    const support = await store.mutate(onlyB,'support',{
      courseId:courseB,category:'bug',content:'B 강의 담당자만 읽을 수 있어야 하는 테스트 버그 접수입니다.',requestId:randomUUID(),
    });
    assert.deepEqual((await store.facilitatorInbox(staffA,courseA)).rows,[]);
    assert.equal((await store.facilitatorInbox(staffB,courseB)).rows[0].id,support.supportId);
    await rejects(() => store.facilitatorInboxDetail(staffA,{courseId:courseA,kind:'bug',itemId:support.supportId}),404);

    await rejects(() => store.snapshot(staffA,courseA,projectB),404);
    await store.mutate(staffA,'manage-student',{courseId:courseA,studentId:both.id,disposition:'suspend',reason:'격리 확인용'});
    await rejects(() => store.join(both,a.inviteCode),403);
    for (const snapshot of snapshots) {
      await rejects(() => snapshot(both,courseA),403);
      assert.deepEqual((await snapshot(both,courseB)).courses.map(course => course.id),[courseB]);
      await rejects(() => snapshot(both,courseB,projectA),404);
      await rejects(() => snapshot(both,courseB,randomUUID()),404);
    }
  });

  test(`${engine} declines ambiguous legacy invite codes without creating a membership`, async t => {
    const {store,a,b} = await fixture(t,engine);
    const {code_hash:codeHash} = await store.one('SELECT code_hash FROM courses WHERE id=?',a.courseId);
    await store.run('UPDATE courses SET code_hash=? WHERE id=?',codeHash,b.courseId);
    await rejects(() => store.join(newcomer,a.inviteCode),400);
    assert.deepEqual(await store.all('SELECT course_id FROM memberships WHERE user_id=?',newcomer.id),[]);
  });
}
