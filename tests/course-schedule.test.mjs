import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createRemoteStore } from '../lib/cloud-domain/store.mjs';
import { migrateCloudCourseSchedule } from '../lib/cloud-runtime.mjs';
import { studentSnapshot } from '../lib/cloud-snapshot.mjs';
import { migrateCourseSchedule } from '../lib/evolution.mjs';
import { postgresDriver } from '../lib/postgres-driver.mjs';
import { createStore } from '../lib/store.mjs';

const professor = { id: 'teacher', email: 'teacher@example.test', role: 'admin' };
const student = { id: 'learner', email: 'learner@example.test', role: 'student' };
const meetings = [
  { day: 'thu', start: '13:30', end: '14:45' },
  { day: 'mon', start: '09:00', end: '10:15' },
];
const scheduled = { name: '데이터베이스 입문', academicYear: 2027, termCode: 'summer', meetings };
const termLabels = {
  spring: '2027학년도 1학기',
  summer: '2027학년도 여름 계절학기',
  fall: '2027학년도 2학기',
  winter: '2027학년도 겨울 계절학기',
};

async function courseFixture(t, engine) {
  const db = engine === 'PostgreSQL' ? new PGlite() : null;
  if (db) {
    t.after(() => db.close());
    await db.exec('CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public');
  }
  const store = db ? await createRemoteStore(postgresDriver(db)) : createStore(':memory:', { seed: false });
  if (!db) t.after(() => store.close());
  if (db) await db.exec('ALTER TABLE profiles ADD COLUMN IF NOT EXISTS mail_default BIGINT NOT NULL DEFAULT 1');
  await store.run('INSERT INTO profiles(id,email,role) VALUES(?,?,?)', professor.id, professor.email, professor.role);
  await store.run('INSERT INTO profiles(id,email,role,student_number) VALUES(?,?,?,?)', student.id, student.email, student.role, '202700001');
  return { store, db };
}

for (const engine of ['SQLite', 'PostgreSQL']) {
  test(`${engine} keeps course names separate from the academic term and each meeting time`, async t => {
    const { store, db } = await courseFixture(t, engine);
    for (const [termCode, term] of Object.entries(termLabels)) {
      const { courseId, inviteCode } = await store.createCourse(professor, { ...scheduled, termCode });
      const expected = {
        id: courseId, name: scheduled.name, term,
        academicYear: scheduled.academicYear, termCode, meetings: [meetings[1], meetings[0]],
      };
      const teacher = await store.snapshot(professor, courseId);
      assert.deepEqual(teacher.course, expected);
      assert.deepEqual(teacher.courses.find(course => course.id === courseId), expected);

      if (termCode === 'summer') {
        await store.join(student, inviteCode);
        const learner = await store.snapshot(student, courseId);
        assert.deepEqual(learner.course, expected);
        assert.deepEqual(learner.courses, [expected]);
        if (db) {
          const fast = await studentSnapshot(db, student, courseId);
          assert.deepEqual(fast.course, expected);
          assert.deepEqual(fast.courses, [expected]);
        }
      }
    }
  });

  test(`${engine} rejects an invalid term, duplicate day or invalid meeting time`, async t => {
    const { store } = await courseFixture(t, engine);
    for (const invalid of [
      { academicYear: 2027.5 },
      { termCode: 'quarter' },
      { meetings: [] },
      { meetings: [{ day: 'weekday', start: '09:00', end: '10:00' }] },
      { meetings: [meetings[0], { day: 'thu', start: '15:00', end: '16:00' }] },
      { meetings: [{ day: 'mon', start: '08:60', end: '10:00' }] },
      { meetings: [{ day: 'mon', start: '10:00', end: '10:00' }] },
      { meetings: [{ day: 'mon', start: '15:00', end: '14:00' }] },
    ]) {
      await assert.rejects(async () => store.createCourse(professor, { ...scheduled, ...invalid }), { status: 400 });
    }
    assert.equal(Number((await store.one('SELECT COUNT(*) n FROM courses')).n), 0);
  });

  test(`${engine} keeps earlier course summaries and invitation links usable`, async t => {
    const { store, db } = await courseFixture(t, engine);
    const legacy = { name: '아이디어 설계 실습(목1-3)', term: '2030-1' };
    const { courseId, inviteCode } = await store.createCourse(professor, legacy);
    await store.join(student, inviteCode);
    const expected = { id: courseId, ...legacy };
    const learner = await store.snapshot(student, courseId);
    assert.deepEqual(learner.course, expected);
    assert.deepEqual(learner.courses, [expected]);
    if (db) {
      const fast = await studentSnapshot(db, student, courseId);
      assert.deepEqual(fast.course, expected);
      assert.deepEqual(fast.courses, [expected]);
    }
  });
}

test('the schedule migration can run twice while preserving rows from older databases', async t => {
  const local = new DatabaseSync(':memory:');
  const cloud = new PGlite();
  t.after(() => local.close());
  t.after(() => cloud.close());
  const legacySchema = `
    CREATE TABLE schema_migrations(id text PRIMARY KEY, applied_at bigint NOT NULL);
    CREATE TABLE courses(id text PRIMARY KEY, name text NOT NULL, term text NOT NULL, invite_code text);
    INSERT INTO courses VALUES('legacy', '기존 강의(목1-3)', '2026-2', 'LEGACY');
  `;
  local.exec(legacySchema);
  await cloud.exec(legacySchema);

  migrateCourseSchedule(local);
  migrateCourseSchedule(local);
  await migrateCloudCourseSchedule(cloud);
  await migrateCloudCourseSchedule(cloud);

  const select = 'SELECT id,name,term,invite_code,academic_year,term_code,meeting_times FROM courses';
  const expected = {
    id: 'legacy', name: '기존 강의(목1-3)', term: '2026-2', invite_code: 'LEGACY',
  };
  const localRow = local.prepare(select).get();
  const cloudRow = (await cloud.query(select)).rows[0];
  for (const { academic_year, term_code, meeting_times, ...row } of [localRow, cloudRow]) {
    assert.deepEqual(row, expected);
    assert.equal(academic_year, null);
    assert.equal(term_code, null);
    assert.equal(meeting_times, null);
  }
});
