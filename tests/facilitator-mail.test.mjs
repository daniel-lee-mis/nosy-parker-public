import assert from 'node:assert/strict';
import test from 'node:test';
import { REPORT_EMAIL } from '../lib/evolution.mjs';
import { listFacilitatorMail } from '../lib/facilitator-mail.mjs';
import { classFixture } from './class-fixture.mjs';

test('the course owner sees independent recent mail lists with private payload fields limited', async t => {
  const { s: store, users: [student], courseId } = classFixture(1);
  t.after(() => store.close());
  const teacher = { id: 'teacher', role: 'admin' };
  store.run("INSERT INTO courses(id,name,term,code_hash,owner_id) VALUES('another-course','별도 강의','2026-2','unused','teacher')");
  store.run("INSERT INTO memberships(user_id,course_id,nickname) VALUES('teacher','another-course','담당 교수')");
  const notify = (id, type, created, recipient, payload = null, course = courseId) =>
    store.run("INSERT INTO notifications(id,type,created_at,updated_at,recipient_id,payload,course_id,status,attempts) VALUES(?,?,?,?,?,?,?,'provider_accepted',1)",
      id, type, created, created, recipient, payload && JSON.stringify(payload), course);
  for (let index = 0; index < 105; index++) {
    notify(`feedback-${index}`, 'feedback', 100 + index, student.id);
  }
  const correction = {
    from: 'sender@example.test', to: REPORT_EMAIL, subject: '학번 정정 요청',
    text: '접수되었습니다.', replyTo: 'extra@example.test',
  };
  notify('correction', 'student-number-correction', 4, teacher.id, correction);
  notify('report', 'report', 3, teacher.id);
  notify('support', 'support', 2, teacher.id);
  notify('teacher-mail', 'admin-mail', 1, student.id);
  notify('other-class', 'report', 300, teacher.id, null, 'another-course');

  const feedback = (await listFacilitatorMail(store, teacher, { courseId, channel: 'student' })).rows;
  assert.equal(feedback.length, 100);
  assert.deepEqual([feedback[0].id, feedback.at(-1).id], ['feedback-104', 'feedback-5']);
  assert.ok(feedback.every(row => row.type === 'feedback' && row.recipient_email === student.email));

  const staff = (await listFacilitatorMail(store, teacher, { courseId, channel: 'staff' })).rows;
  assert.deepEqual(staff.map(row => row.id), ['correction', 'report', 'support', 'teacher-mail']);
  assert.deepEqual(staff.map(row => row.recipient_email), [REPORT_EMAIL, REPORT_EMAIL, REPORT_EMAIL, student.email]);
  assert.deepEqual(staff[0].payload, { from: correction.from, subject: correction.subject, text: correction.text });
  assert.deepEqual(Object.keys(staff[1]).sort(),
    ['attempts', 'created_at', 'id', 'last_error', 'payload', 'recipient_email', 'status', 'type']);
  assert.equal(staff[1].payload, null);
  assert.equal(staff[1].attempts, 1);
  await assert.rejects(listFacilitatorMail(store, student, { courseId, channel: 'staff' }), { status: 403 });
  await assert.rejects(listFacilitatorMail(store, { id: 'another-teacher', role: 'admin' }, { courseId, channel: 'staff' }), { status: 403 });
  await assert.rejects(listFacilitatorMail(store, teacher, { courseId, channel: 'all' }), { status: 400 });
});
