import {demoInvite} from './demo-invite.mjs';
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRemoteStore } from '../lib/cloud-domain/store.mjs';
import { migrateStudentNumberCorrectionReason as migrateRemoteReason } from '../lib/cloud-domain/student-number-corrections.mjs';
import { migrateCloudStudentNumberCorrections } from '../lib/cloud-runtime.mjs';
import { postgresDriver } from '../lib/postgres-driver.mjs';
import { createStore } from '../lib/store.mjs';
import { migrateStudentNumberCorrectionReason, STUDENT_NUMBER_CORRECTION_MIGRATION, STUDENT_NUMBER_CORRECTION_REASON_MIGRATION } from '../lib/student-number-corrections.mjs';

const courseId = 'demo-design-lab';
const origin = 'http://127.0.0.1:3112';
const reason = '학번 입력 과정에서 생긴 오타입니다.';
const official = studentNumber => ({studentNumber, name:'테스트용 성명', department:'테스트학과'});
const login = async (store, id) => store.session((await store.login(id)).token);
const rejectStatus = (action, status) => assert.rejects(async () => action(), error => error.status === status);
const currentNumber = async (store, id) => (await store.one('SELECT student_number FROM profiles WHERE id=?', id)).student_number;

for (const backend of ['SQLite', 'PostgreSQL']) {
  const fixture = async t => {
    if (backend === 'SQLite') {
      const store = createStore(':memory:');
      t.after(()=>store.close());
      return store;
    }
    const db = new PGlite();
    t.after(()=>db.close());
    return createRemoteStore(postgresDriver(db), {seed:true});
  };

  test(`${backend} first enrollment is immutable without a scoped roster-backed correction`, async t => {
    const store = await fixture(t);
    const student = await login(store, 'student-1');
    const otherStudent = await login(store, 'student-3');
    const teacher = await login(store, 'professor');
    const otherTeacher = {id:'other-teacher',role:'admin'};
    await store.run('INSERT INTO profiles(id,email,role) VALUES(?,?,?)',otherTeacher.id,'other-teacher@example.test',otherTeacher.role);
    await store.run('INSERT INTO memberships(user_id,course_id,nickname) VALUES(?,?,?)',otherTeacher.id,courseId,'별도 담당 교수');

    await rejectStatus(()=>store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000123',reason},origin),409);
    await store.saveStudentNumber(student,{studentNumber:'000122',mailEnabled:false});
    await store.saveStudentNumber(student,{studentNumber:'000122',mailEnabled:true});
    assert.equal((await store.member(student,courseId)).mail_enabled,0);
    await rejectStatus(()=>store.saveStudentNumber(student,{studentNumber:'000123'}),409);
    await store.saveStudentNumber(otherStudent,{studentNumber:'000125'});

    assert.deepEqual(await store.myStudentNumberCorrection(student,courseId),{request:null});
    const beforeActivity = (await store.studentActivity(teacher,courseId)).find(row=>row.nickname==='호기심 많은 수달');
    for (const invalid of [undefined, null, 1, '\n  \t', '가'.repeat(501)]) {
      await assert.rejects(async()=>store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000123',reason:invalid},origin),
        error=>error.status===400 && error.message==='정정 사유를 1~500자로 입력해 주세요.');
    }
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM student_number_corrections')).n,0);
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM notifications')).n,0);
    const pending = await store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000123',reason:`  ${reason}\n`},origin);
    assert.ok(pending.notificationId);
    const identical = await store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000123',reason:'두 번째 제출 내용'},origin);
    assert.equal(identical.message,pending.message);
    assert.equal(identical.notificationId,undefined);
    await rejectStatus(()=>store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000124',reason},origin),409);
    await rejectStatus(()=>store.requestStudentNumberCorrection(student,{courseId:'demo-idea-lab',requestedNumber:'000124',reason},origin),403);
    await rejectStatus(()=>store.listStudentNumberCorrections(student,courseId),403);
    await rejectStatus(()=>store.listStudentNumberCorrections(otherTeacher,courseId),403);
    assert.deepEqual(await store.myStudentNumberCorrection(otherStudent,courseId),{request:null});
    assert.equal((await store.myStudentNumberCorrection(student,courseId)).request.reason,reason);
    const listed = (await store.listStudentNumberCorrections(teacher,courseId))[0];
    assert.equal(listed.reason,reason);
    assert.equal(listed.officialName,null);
    assert.equal(listed.canApprove,false);
    const review = {courseId,correctionId:listed.id,decision:'approve'};
    await rejectStatus(()=>store.reviewStudentNumberCorrection(otherTeacher,review),403);
    await rejectStatus(()=>store.reviewStudentNumberCorrection(teacher,{...review,courseId:'demo-idea-lab'}),404);
    await rejectStatus(()=>store.reviewStudentNumberCorrection(teacher,review),409);
    assert.equal((await store.officialActivity(teacher,courseId)).issues.corrections,1);

    await store.replaceOfficialRoster(teacher,courseId,[official('000123'),official('000125')]);
    const [ready] = await store.listStudentNumberCorrections(teacher,courseId);
    assert.equal(ready.officialName,'테스트용 성명');
    assert.equal(ready.officialDepartment,'테스트학과');
    assert.equal(ready.canApprove,true);
    assert.equal((await store.myStudentNumberCorrection(student,courseId)).request.status,'pending');
    await store.mutate(teacher,'manage-student',{courseId,studentId:student.id,disposition:'suspend',reason:'테스트 정지'});
    await rejectStatus(()=>store.reviewStudentNumberCorrection(teacher,review),409);
    await store.mutate(teacher,'manage-student',{courseId,studentId:student.id,disposition:'restore',reason:'테스트 복원'});
    await store.reviewStudentNumberCorrection(teacher,review);
    await store.reviewStudentNumberCorrection(teacher,review);
    assert.equal(await currentNumber(store,student.id),'000123');
    assert.equal((await store.myStudentNumberCorrection(student,courseId)).request.status,'approved');
    const integrated = await store.officialActivity(teacher,courseId);
    assert.equal(integrated.issues.corrections,0);
    const afterActivity = integrated.rows.find(row=>row.nickname===beforeActivity.nickname);
    assert.deepEqual(afterActivity.projects,beforeActivity.projects);
    assert.equal(afterActivity.feedbackCount,beforeActivity.feedbackCount);
    const note = await store.one('SELECT status, payload FROM notifications WHERE id=?',pending.notificationId);
    assert.equal(note.status,'cancelled');
    assert.equal(note.payload,null);

    const longReason = '라'.repeat(500);
    const duplicate = await store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000125',reason:longReason},origin);
    assert.ok(duplicate.notificationId);
    const assigned = (await store.listStudentNumberCorrections(teacher,courseId)).find(row=>row.status==='pending');
    assert.equal(assigned.reason,longReason);
    assert.equal(assigned.canApprove,false);
    await rejectStatus(()=>store.reviewStudentNumberCorrection(teacher,{...review,correctionId:assigned.id}),409);
    await store.reviewStudentNumberCorrection(teacher,{...review,correctionId:assigned.id,decision:'reject'});
    assert.equal((await store.myStudentNumberCorrection(student,courseId)).request.status,'rejected');
    assert.equal(await currentNumber(store,student.id),'000123');
    assert.equal((await store.one("SELECT count(*) AS n FROM notifications WHERE type='student-number-correction'")).n,2);
  });

  test(`${backend} can't approve a stale request from a different course after correcting and reverting the number`, async t => {
    const store = await fixture(t);
    const student = await login(store,'student-0');
    const teacher = await login(store,'professor');
    await store.saveStudentNumber(student,{studentNumber:'000211'});
    await store.join(student,await demoInvite(store, 'demo-idea-lab'));
    await store.replaceOfficialRoster(teacher,courseId,[official('000213')]);
    await store.replaceOfficialRoster(teacher,'demo-idea-lab',[official('000211'),official('000212')]);
    await store.requestStudentNumberCorrection(student,{courseId,requestedNumber:'000213',reason},origin);
    const stale = (await store.listStudentNumberCorrections(teacher,courseId))[0];
    assert.equal(stale.canApprove,true);

    for(const requestedNumber of ['000212','000211']){
      await store.requestStudentNumberCorrection(student,{courseId:'demo-idea-lab',requestedNumber,reason},origin);
      const open = (await store.listStudentNumberCorrections(teacher,'demo-idea-lab')).find(row=>row.status==='pending');
      await store.reviewStudentNumberCorrection(teacher,{courseId:'demo-idea-lab',correctionId:open.id,decision:'approve'});
    }
    assert.equal(await currentNumber(store,student.id),'000211');
    assert.equal((await store.listStudentNumberCorrections(teacher,courseId))[0].canApprove,false);
    await rejectStatus(()=>store.reviewStudentNumberCorrection(teacher,{courseId,correctionId:stale.id,decision:'approve'}),409);
    assert.equal(await currentNumber(store,student.id),'000211');
  });
}

test('SQLite adds the reason once and permits approval of a request created before reasons were collected', async t => {
  const store = createStore(':memory:');
  t.after(()=>store.close());
  store.db.exec('ALTER TABLE student_number_corrections DROP COLUMN reason');
  store.run('DELETE FROM schema_migrations WHERE id=?',STUDENT_NUMBER_CORRECTION_REASON_MIGRATION);
  const student = await login(store,'student-1');
  const teacher = await login(store,'professor');
  store.saveStudentNumber(student,{studentNumber:'000221'});
  store.run(`INSERT INTO student_number_corrections(id,course_id,user_id,current_number,current_revision,requested_number,requested_at)
    VALUES(?,?,?,?,?,?,?)`,'existing-sqlite-request',courseId,student.id,'000221',0,'000222',Date.now());
  migrateStudentNumberCorrectionReason(store.db);
  migrateStudentNumberCorrectionReason(store.db);
  assert.equal(store.one('SELECT COUNT(*) AS n FROM schema_migrations WHERE id=?',STUDENT_NUMBER_CORRECTION_REASON_MIGRATION).n,1);
  assert.equal(store.myStudentNumberCorrection(student,courseId).request.reason,null);
  assert.equal(store.listStudentNumberCorrections(teacher,courseId)[0].reason,null);
  store.replaceOfficialRoster(teacher,courseId,[official('000222')]);
  store.reviewStudentNumberCorrection(teacher,{courseId,correctionId:'existing-sqlite-request',decision:'approve'});
  assert.equal(await currentNumber(store,student.id),'000222');
});

test('PostgreSQL correction migration upgrades an existing schema and keeps the table private', async t => {
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec(`CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE course_app_backup_reader;
    GRANT USAGE ON SCHEMA course_workspace TO course_app_backup_reader;`);
  const store = await createRemoteStore(postgresDriver(db),{seed:true});
  await db.exec('DROP TABLE student_number_corrections');
  await store.run('DELETE FROM schema_migrations WHERE id=?',STUDENT_NUMBER_CORRECTION_REASON_MIGRATION);
  await migrateCloudStudentNumberCorrections(db);
  await migrateCloudStudentNumberCorrections(db);
  assert.ok(await store.one('SELECT id FROM schema_migrations WHERE id=?',STUDENT_NUMBER_CORRECTION_MIGRATION));
  const student = await login(store,'student-1');
  const teacher = await login(store,'professor');
  await store.saveStudentNumber(student,{studentNumber:'000221'});
  await store.run(`INSERT INTO student_number_corrections(id,course_id,user_id,current_number,current_revision,requested_number,requested_at)
    VALUES(?,?,?,?,?,?,?)`,'existing-postgres-request',courseId,student.id,'000221',0,'000222',Date.now());
  await migrateRemoteReason(postgresDriver(db));
  await migrateRemoteReason(postgresDriver(db));
  assert.equal((await store.one('SELECT COUNT(*) AS n FROM schema_migrations WHERE id=?',STUDENT_NUMBER_CORRECTION_REASON_MIGRATION)).n,1);
  assert.equal((await store.myStudentNumberCorrection(student,courseId)).request.reason,null);
  assert.equal((await store.listStudentNumberCorrections(teacher,courseId))[0].reason,null);
  const {rows:[privileges]} = await db.query(`SELECT relrowsecurity AS rls,
    has_table_privilege('anon',oid,'SELECT') AS anonymous_read,
    has_table_privilege('authenticated',oid,'SELECT') AS student_read,
    has_table_privilege('course_app_backup_reader',oid,'SELECT') AS backup_read,
    has_table_privilege('course_app_backup_reader',oid,'UPDATE') AS backup_write
    FROM pg_class WHERE oid='student_number_corrections'::regclass`);
  assert.deepEqual(privileges,{rls:true,anonymous_read:false,student_read:false,backup_read:true,backup_write:false});
  await db.exec('SET ROLE course_app_backup_reader');
  assert.deepEqual((await db.query('SELECT requested_number,reason FROM student_number_corrections')).rows,[{requested_number:'000222',reason:null}]);
});
