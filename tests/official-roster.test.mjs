import {demoInvite} from './demo-invite.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createStore } from '../lib/store.mjs';
import { createRemoteStore } from '../lib/cloud-domain/store.mjs';
import { migrateCloudOfficialRoster } from '../lib/cloud-runtime.mjs';
import { REPORT_EMAIL } from '../lib/evolution.mjs';
import { PROJECT_REGISTRATION_REMINDER_MAIL } from '../lib/mail-content.mjs';
import { postgresDriver } from '../lib/postgres-driver.mjs';

const courseId = 'demo-design-lab';
const rosterRow = (number, name = '연습 학생') => ({
  studentNumber: String(number).padStart(6, '0'), name, department: '연습학과',
});
const localStore = async t => {
  const store = createStore(':memory:');
  t.after(() => store.close());
  return store;
};
const cloudStore = async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public');
  return createRemoteStore(postgresDriver(db), { seed: true });
};
const sessionFor = async (store, id) => store.session((await store.login(id)).token);

for (const [label, setup] of [['SQLite', localStore], ['PostgreSQL', cloudStore]]) {
  test(`${label} project reminders use ownership, current official eligibility, and stored contact preferences`, async t => {
    const store=await setup(t);
    const teacher=await sessionFor(store,'professor');
    const learners=await Promise.all([0,1,6].map(id=>sessionFor(store,`student-${id}`)));
    const [hidden,archived,eligible]=learners;
    for (const [index,student] of learners.entries()) await store.saveStudentNumber(student,{studentNumber:rosterRow(index+1).studentNumber});
    const [hiddenNick,archivedNick,eligibleNick]=await Promise.all(learners.map(async student=>(await store.member(student,courseId)).nickname));
    await store.run('UPDATE projects SET hidden=1 WHERE owner_id=?',hidden.id);
    await store.run('UPDATE projects SET archived=1 WHERE owner_id=?',archived.id);
    await store.replaceOfficialRoster(teacher,courseId,[rosterRow(1),rosterRow(2),rosterRow(3)]);
    const canSend=async nickname=>(await store.studentIdentity(teacher,courseId,nickname)).canSendProjectReminder;
    const queue=(actor,target,course=courseId,requestId=randomUUID())=>store.mutate(actor,PROJECT_REGISTRATION_REMINDER_MAIL,
      {courseId:course,studentId:target.id,requestId},'https://reminder.example.test');
    const blocked=(fn,status)=>assert.rejects(async()=>fn(),error=>error.status===status);
    assert.deepEqual([await canSend(hiddenNick),await canSend(archivedNick),await canSend(eligibleNick)],[false,false,true]);
    assert.deepEqual((await store.reminderPreview(teacher,courseId)).recipients.map(row=>row.nickname),[eligibleNick]);
    await blocked(()=>queue(teacher,hidden),409);
    await blocked(()=>queue(teacher,archived),409);
    await blocked(()=>queue(teacher,eligible,'demo-idea-lab'),409);
    await blocked(()=>queue(eligible,eligible),403);
    const otherTeacher={id:'other-teacher',role:'admin'};
    await store.run('INSERT INTO profiles(id,email,role) VALUES(?,?,?)',otherTeacher.id,'other-faculty@example.test','admin');
    await store.run('INSERT INTO memberships(user_id,course_id,nickname) VALUES(?,?,?)',otherTeacher.id,courseId,'강의 소유자 아님');
    await blocked(()=>queue(otherTeacher,eligible),403);

    const email=eligible.email;
    await store.run("UPDATE profiles SET email='' WHERE id=?",eligible.id);
    assert.equal(await canSend(eligibleNick),false);
    await blocked(()=>queue(teacher,eligible),409);
    await store.run('UPDATE profiles SET email=? WHERE id=?',email,eligible.id);
    for(const [language,subject] of [['ko',/개인 프로젝트 등록/],['en',/Register your individual project/],['zh',/请登记个人项目/]]){
      await store.saveLanguage(eligible,language);
      const requestId=randomUUID();
      const {notificationId}=await queue(teacher,eligible,courseId,requestId);
      assert.equal((await queue(teacher,eligible,courseId,requestId)).notificationId,notificationId);
      const claimed=await store.claimNotification(notificationId);
      assert.match(claimed.payload.subject,subject);
      assert.equal(claimed.payload.to,email);
      assert.equal(claimed.payload.replyTo,REPORT_EMAIL);
      assert.equal((await queue(teacher,eligible)).notificationId,notificationId);
      await store.finishNotification(notificationId,'preview');
    }
    const unresolved=await queue(teacher,eligible);
    await store.claimNotification(unresolved.notificationId);
    await store.finishNotification(unresolved.notificationId,'unknown');
    assert.equal((await queue(teacher,eligible)).notificationId,unresolved.notificationId);
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM notifications WHERE type=?',PROJECT_REGISTRATION_REMINDER_MAIL)).n,4);
  });

  test(`${label} compares official enrollment and freshly previews eligible reminders`, async t => {
    const store = await setup(t);
    const teacher = await sessionFor(store, 'professor');
    const students = await Promise.all([0, 1, 2, 3, 4, 5, 6].map(id => sessionFor(store, `student-${id}`)));
    for (const [index, student] of students.entries()) {
      if (index === 5) continue;
      await store.saveStudentNumber(student, { studentNumber: rosterRow(index + 1).studentNumber });
    }
    await store.run('UPDATE projects SET hidden=1 WHERE id=?', 'project-0');
    await store.run('UPDATE projects SET archived=1 WHERE id=?', 'project-1');
    await store.mutate(teacher, 'manage-student', { courseId, studentId: students[2].id, disposition: 'suspend', reason: '연습용 정지' });
    await store.join(students[4], await demoInvite(store, 'demo-idea-lab'));

    const imported = [rosterRow(7, '신규 등록 대상'), rosterRow(1), rosterRow(2), rosterRow(3), rosterRow(9)];
    const comparison = await store.replaceOfficialRoster(teacher, courseId, imported);
    assert.deepEqual(comparison.rows.map(row => [row.studentNumber, row.status, row.projectCount]), [
      ['000001', 'matched', 1], ['000002', 'matched', 1], ['000003', 'inactive', 1],
      ['000007', 'matched', 0], ['000009', 'no-account', null],
    ]);
    assert.deepEqual(comparison.unmatchedAccounts.map(row => row.studentNumber).sort(), ['000004', '000005', null]);
    assert.equal(comparison.rows.at(-1).nickname, null);
    assert.ok([...comparison.rows, ...comparison.unmatchedAccounts].every(row => !Object.hasOwn(row, 'email')));

    const otherCourse = await store.replaceOfficialRoster(teacher, 'demo-idea-lab', [rosterRow(7), rosterRow(5)]);
    assert.deepEqual(otherCourse.rows.map(row => [row.studentNumber, row.status, row.projectCount]), [
      ['000005', 'matched', 0], ['000007', 'no-account', null],
    ]);
    assert.deepEqual(await store.officialRoster(teacher, courseId), comparison);

    const preview = await store.reminderPreview(teacher, courseId);
    assert.ok(preview.checkedAt <= Date.now() && preview.checkedAt > 0);
    assert.deepEqual(preview.recipients.map(row => [row.studentNumber, row.name, row.email]), [
      ['000007', '신규 등록 대상', 'student7@example.test'],
    ]);
    await store.mutate(students[6], 'save-project', { courseId, title: '연습 프로젝트', audience: '학생',
      solution: '간단한 실험', question: '개선 방법', requestId: randomUUID() });
    assert.deepEqual((await store.reminderPreview(teacher, courseId)).recipients, []);
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM notifications')).n, 0);

    for (const invalid of [[], [rosterRow(1), rosterRow(1)], [{ ...rosterRow(1), studentNumber: 123456 }],
      [{ ...rosterRow(1), department: ' ' }]]) {
      await assert.rejects(async () => store.replaceOfficialRoster(teacher, courseId, invalid), err => err.status === 400);
    }
    assert.equal((await store.officialRoster(teacher, courseId)).rows.length, imported.length);
    await store.replaceOfficialRoster(teacher, courseId, [rosterRow(2)]);
    assert.deepEqual((await store.officialRoster(teacher, courseId)).rows.map(row => row.studentNumber), ['000002']);
    assert.deepEqual(await store.officialRoster(teacher, 'demo-idea-lab'), otherCourse);
  });

  test(`${label} restricts official roster reads, replacement and preview to the course owner`, async t => {
    const store = await setup(t);
    const student = await sessionFor(store, 'student-0');
    const otherTeacher = { id: 'other-teacher', role: 'admin' };
    await store.run('INSERT INTO profiles(id,email,role) VALUES(?,?,?)', otherTeacher.id, 'other@example.test', otherTeacher.role);
    await store.run('INSERT INTO memberships(user_id,course_id,nickname) VALUES(?,?,?)', otherTeacher.id, courseId, '다른 담당자');
    for (const user of [student, otherTeacher]) {
      await assert.rejects(async () => store.officialRoster(user, courseId), err => err.status === 403);
      await assert.rejects(async () => store.replaceOfficialRoster(user, courseId, [rosterRow(1)]), err => err.status === 403);
      await assert.rejects(async () => store.reminderPreview(user, courseId), err => err.status === 403);
      await assert.rejects(async () => store.officialActivity(user, courseId), err => err.status === 403);
      await assert.rejects(async () => store.officialIssues(user, courseId), err => err.status === 403);
      await assert.rejects(async () => store.officialActivityExport(user, courseId), err => err.status === 403);
      await assert.rejects(async () => store.studentIdentity(user, courseId, '임의 닉네임'), err => err.status === 403);
    }
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM course_official_roster')).n, 0);
  });

  test(`${label} scopes activity and separates identity and exceptions on demand`, async t => {
    const store = await setup(t);
    const teacher = await sessionFor(store, 'professor');
    const students = await Promise.all([0, 1, 2, 3].map(id => sessionFor(store, `student-${id}`)));
    for (const [index, user] of students.entries()) {
      await store.saveStudentNumber(user, {studentNumber:rosterRow(index + 1).studentNumber});
    }
    const [owner, writer, peer, unmatched] = students;
    const [ownerNick, writerNick, peerNick, unmatchedNick] = await Promise.all(students.map(async user => (await store.member(user, courseId)).nickname));
    for (const user of [owner, peer]) {
      await store.mutate(user, 'helpful-feedback', {courseId, feedbackId:'welcome-feedback', helpful:true});
    }
    const fallback = await store.officialActivity(teacher, courseId);
    assert.equal(fallback.hasRoster, false);
    assert.equal(fallback.rosterCount,0);
    assert.deepEqual(fallback.issues, {noAccount:0,inactive:0,unmatched:0,corrections:0});
    assert.deepEqual(fallback.rows.map(({helpfulReceived,...legacyActivity})=>legacyActivity), await store.studentActivity(teacher, courseId));
    assert.equal(await store.courseActivitySummary(teacher,courseId),null);
    assert.equal(await store.courseActivitySummary(writer,courseId),null);
    assert.deepEqual(await store.officialIssues(teacher, courseId), {rows:[],unmatchedAccounts:[]});
    const fallbackExport = await store.officialActivityExport(teacher, courseId);
    assert.deepEqual(fallbackExport.rows, []);
    assert.equal(fallbackExport.unmatchedAccounts.length, 7);
    assert.equal(fallbackExport.unmatchedAccounts.find(row => row.nickname === writerNick).activity.helpfulReceived, 2);

    const official = [rosterRow(1, '공식 등록자'), rosterRow(2), rosterRow(3), rosterRow(9)];
    await store.replaceOfficialRoster(teacher, courseId, official);
    await store.mutate(teacher, 'manage-student', {courseId, studentId:peer.id, disposition:'suspend', reason:'연습용 정지'});
    const activity = await store.officialActivity(teacher, courseId);
    assert.equal(activity.hasRoster, true);
    assert.equal(activity.rosterCount,official.length);
    assert.deepEqual(activity.issues, {noAccount:1,inactive:1,unmatched:4,corrections:0});
    assert.deepEqual(activity.rows.map(row => row.nickname).sort(), [ownerNick,writerNick,peerNick].sort());
    assert.ok(!activity.rows.some(row=>row.nickname===unmatchedNick));
    assert.deepEqual(Object.keys(activity.rows[0]).sort(), ['feedbackCount','helpfulReceived','nickname','projects','status']);
    const writerActivity = activity.rows.find(row => row.nickname === writerNick);
    assert.equal(writerActivity.feedbackCount, 1);
    assert.equal(writerActivity.helpfulReceived, 1);
    assert.equal(activity.rows.find(row => row.nickname === ownerNick).helpfulReceived, 0);
    assert.equal(activity.rows.find(row => row.nickname === peerNick).status, 'suspended');

    const issues = await store.officialIssues(teacher, courseId);
    assert.deepEqual(issues.rows.map(row => row.status), ['inactive','no-account']);
    assert.ok(issues.unmatchedAccounts.some(row => row.nickname === unmatchedNick));
    const {activity:ownerDetail,...ownerIdentity}=await store.studentIdentity(teacher, courseId, ownerNick);
    assert.deepEqual(ownerIdentity, {
      studentNumber:'000001', name:'공식 등록자', department:'연습학과', email:owner.email, studentId:owner.id, status:'active', canSendProjectReminder:false,
    });
    assert.equal(ownerDetail.projects[0].id,'project-0');
    assert.deepEqual(ownerDetail.feedbackProjects,[]);
    const {activity:unmatchedDetail,...unmatchedIdentity}=await store.studentIdentity(teacher, courseId, unmatchedNick);
    assert.deepEqual(unmatchedIdentity, {
      studentNumber:'000004', name:null, department:null, email:unmatched.email, studentId:unmatched.id, status:'active', canSendProjectReminder:false,
    });
    assert.equal(unmatchedDetail.projects[0].id,'project-3');
    await assert.rejects(async () => store.studentIdentity(teacher, 'demo-idea-lab', ownerNick), err => err.status === 404);

    const exported = await store.officialActivityExport(teacher, courseId);
    assert.deepEqual(exported.course, {name:'아이디어 설계 실습', term:'2030학년도 1학기'});
    assert.equal(exported.rows.length, 4);
    assert.deepEqual(exported.rows.find(row => row.nickname === writerNick).activity, writerActivity);
    assert.equal(exported.rows.find(row => row.status === 'no-account').activity, null);
    assert.equal(exported.unmatchedAccounts.find(row => row.nickname === unmatchedNick).activity.projects.length, 1);
    assert.doesNotMatch(JSON.stringify(exported), /"email"|@example\.test/);

    const saved=await store.mutate(writer, 'save-project', {courseId, title:'복수 프로젝트 확인', audience:'학생',
      solution:'간단한 실험', question:'개선 방법', requestId:randomUUID()});
    const updated=(await store.officialActivityExport(teacher, courseId)).rows.find(row => row.nickname === writerNick);
    assert.equal(updated.projectCount, 2);
    assert.equal(updated.activity.projects.length, 2);
    assert.ok(updated.activity.projects.some(project => project.id === saved.projectId));

    const newTitle='새 제목으로 바뀐 프로젝트';
    await store.mutate(owner, 'save-project', {courseId, projectId:'project-0', baseVersion:1, title:newTitle,
      audience:'학생', solution:'연습', question:'무엇을 개선할까요?', changelog:'제목을 바꿨어요.', requestId:randomUUID()});
    await store.run('UPDATE projects SET hidden=1 WHERE id=?','project-3');
    await store.run('UPDATE projects SET archived=1 WHERE id IN (?,?)','project-1','project-4');
    const insertFeedback = (id,projectId,kind='feedback',hidden=0,deleted=0,parentId=null,authorId=writer.id,nickname=writerNick) => store.run(`INSERT INTO feedbacks
      (id,project_id,version,author_id,nickname,kind,hidden,deleted,parent_id,content,created_at) VALUES(?,?,1,?,?,?,?,?,?,?,?)`,
      id,projectId,authorId,nickname,kind,hidden,deleted,parentId,'연습용 의견',Date.now());
    await insertFeedback('second-feedback','project-0');
    await insertFeedback('second-target','project-2');
    await insertFeedback('hidden-target','project-3');
    await insertFeedback('archived-target','project-4');
    await insertFeedback('hidden-feedback','project-5','feedback',1);
    await insertFeedback('deleted-feedback','project-5','feedback',0,1);
    await insertFeedback('extra-reply','project-0','reply',0,0,'welcome-feedback');
    await insertFeedback('extra-memo','project-1','memo');

    const {activity:writerDetail}=await store.studentIdentity(teacher, courseId, writerNick);
    assert.equal(writerDetail.feedbackCount,3);
    assert.equal(writerDetail.helpfulReceived,1);
    assert.deepEqual(writerDetail.feedbackProjects.map(item=>[item.id,item.feedbackCount]).sort(), [['project-0',2],['project-2',1]]);
    assert.equal(writerDetail.feedbackProjects.find(item=>item.id==='project-0').title,newTitle);
    assert.ok(writerDetail.projects.some(project=>project.id==='project-1'&&project.archived));
    assert.ok(writerDetail.projects.some(project=>project.id===saved.projectId));
    const inactiveDetail=await store.studentIdentity(teacher, courseId, peerNick);
    assert.equal(inactiveDetail.status,'suspended');
    assert.equal(inactiveDetail.activity.projects[0].id,'project-2');
    assert.equal((await store.studentIdentity(teacher, courseId, unmatchedNick)).activity.projects[0].hidden,true);

    await insertFeedback('unmatched-author','project-5','feedback',0,0,null,unmatched.id,unmatchedNick);
    await insertFeedback('inactive-author-history','project-5','feedback',0,0,null,peer.id,peerNick);
    const summary=await store.courseActivitySummary(teacher,courseId);
    assert.deepEqual(summary,{
      rosterCount:4,linkedCount:3,stats:{
        projects:{average:1,stdDev:Math.sqrt(0.5),min:0,max:2,median:1},
        feedback:{average:1,stdDev:Math.sqrt(1.5),min:0,max:3,median:0.5},
      },
    });
    assert.deepEqual(await store.courseActivitySummary(writer,courseId),summary);
    assert.deepEqual(await store.courseActivitySummary(unmatched,courseId),summary);
    await assert.rejects(async()=>store.courseActivitySummary(null,courseId),err=>err.status===401);
    await assert.rejects(async()=>store.courseActivitySummary(peer,courseId),err=>err.status===403);
    await assert.rejects(async()=>store.courseActivitySummary(writer,'demo-idea-lab'),err=>err.status===403);
    const unregistered=await sessionFor(store,'student-5');
    await assert.rejects(async()=>store.courseActivitySummary(unregistered,courseId),err=>err.status===403);
  });

  test(`${label} validates and writes the optional roster in the course creation transaction`, async t => {
    const store = await setup(t);
    const teacher = await sessionFor(store, 'professor');
    const student = await sessionFor(store, 'student-0');
    const body = {name:'새 강의',term:'연습 학기'};
    const courseCount = async () => (await store.one('SELECT COUNT(*) AS n FROM courses')).n;
    const ownerCount = async () => (await store.one('SELECT COUNT(*) AS n FROM memberships WHERE user_id=?', teacher.id)).n;
    const before = [await courseCount(), await ownerCount()];
    await assert.rejects(async () => store.createCourse(student, {...body, rosterRows:[rosterRow(1)]}), err => err.status === 403);
    await assert.rejects(async () => store.createCourse(teacher, {...body, rosterRows:[rosterRow(1),rosterRow(1)]}), err => err.status === 400);
    assert.deepEqual([await courseCount(), await ownerCount()], before);

    if (label === 'SQLite') {
      store.db.exec(`CREATE TRIGGER reject_fixture_roster BEFORE INSERT ON course_official_roster
        WHEN NEW.student_number='000013' BEGIN SELECT RAISE(ABORT,'fixture roster insert rejected'); END;`);
    } else {
      await store.db.exec(`CREATE FUNCTION reject_fixture_roster() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.student_number='000013' THEN RAISE EXCEPTION 'fixture roster insert rejected'; END IF;
        RETURN NEW; END; $$;
        CREATE TRIGGER reject_fixture_roster BEFORE INSERT ON course_official_roster FOR EACH ROW EXECUTE FUNCTION reject_fixture_roster();`);
    }
    await assert.rejects(async () => store.createCourse(teacher, {...body, rosterRows:[rosterRow(1),rosterRow(13)]}), /fixture roster insert rejected/);
    assert.deepEqual([await courseCount(), await ownerCount()], before);
    assert.equal((await store.one('SELECT COUNT(*) AS n FROM course_official_roster')).n, 0);

    const created = await store.createCourse(teacher, {...body, rosterRows:[rosterRow(1),rosterRow(2)]});
    assert.deepEqual((await store.officialRoster(teacher, created.courseId)).rows.map(row => row.status), ['no-account','no-account']);
    const createdWithoutRoster = await store.createCourse(teacher, {...body, name:'명단 없는 강의'});
    assert.deepEqual(await store.officialActivityExport(teacher, createdWithoutRoster.courseId),
      {course:{name:'명단 없는 강의',term:'연습 학기'},rows:[],unmatchedAccounts:[]});
    await store.saveStudentNumber(student, {studentNumber:rosterRow(3).studentNumber});
    await store.join(student, created.inviteCode);
    assert.equal((await store.officialIssues(teacher, created.courseId)).unmatchedAccounts[0].studentNumber, '000003');
  });
}

test('PostgreSQL roster migration keeps private data restricted and readable by the backup role', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE course_app_backup_reader;
    GRANT USAGE ON SCHEMA course_workspace TO course_app_backup_reader;`);
  const store = await createRemoteStore(postgresDriver(db), { seed: true });
  await db.exec('DROP TABLE course_official_roster');
  await migrateCloudOfficialRoster(db);
  await migrateCloudOfficialRoster(db);
  await store.replaceOfficialRoster(await sessionFor(store, 'professor'), courseId, [rosterRow(1)]);
  const { rows: [privileges] } = await db.query(`SELECT relrowsecurity AS rls,
    has_table_privilege('anon',oid,'SELECT') AS anonymous_read,
    has_table_privilege('authenticated',oid,'SELECT') AS student_read,
    has_table_privilege('course_app_backup_reader',oid,'SELECT') AS backup_read,
    has_table_privilege('course_app_backup_reader',oid,'INSERT') AS backup_write
    FROM pg_class WHERE oid='course_official_roster'::regclass`);
  assert.deepEqual(privileges, { rls: true, anonymous_read: false, student_read: false, backup_read: true, backup_write: false });
  await db.exec('SET ROLE course_app_backup_reader');
  assert.deepEqual((await db.query('SELECT student_number FROM course_official_roster')).rows, [{ student_number: '000001' }]);
});
