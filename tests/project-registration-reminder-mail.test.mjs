import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { REPORT_EMAIL } from '../lib/evolution.mjs';
import { listFacilitatorMail } from '../lib/facilitator-mail.mjs';
import { safeMailMessage } from '../lib/mail-content.mjs';
import { processMailJobs } from '../lib/mail-jobs.mjs';
import { deliver } from '../lib/mail.mjs';
import { MAIL_FROM } from '../lib/store.mjs';
import { classFixture } from './class-fixture.mjs';

test('individual project reminders address the student and recheck eligibility before sending', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { s: store, users, courseId } = classFixture(4);
  t.after(() => store.close());
  const teacher = { id: 'teacher', role: 'admin' };
  const origin = 'https://reminder.example.test';
  const type = 'project-registration-reminder';
  store.run('DELETE FROM versions');
  store.run('DELETE FROM projects');
  const roster = users.map((student, index) => ({
    studentNumber: store.one('SELECT student_number FROM profiles WHERE id=?', student.id).student_number,
    name: `가상 이름 ${index}`,
    department: '시험학과',
  }));
  store.replaceOfficialRoster(teacher, courseId, roster);

  const remind = (student, requestId = randomUUID()) => store.mutate(teacher, type, { courseId, studentId: student.id, requestId }, origin);
  const requestId = randomUUID();
  const ready = remind(users[0], requestId);
  assert.ok(ready.notificationId);
  assert.equal(remind(users[0], requestId).notificationId, ready.notificationId);
  assert.equal(remind(users[0]).notificationId, ready.notificationId);
  const registered = remind(users[1]);
  const offRoster = remind(users[2]);
  const suspended = remind(users[3]);
  assert.equal(store.one('SELECT count(*) n FROM notifications WHERE type=?', type).n, 4);
  const currentEmail = 'current-student@example.test';
  store.run('UPDATE profiles SET email=? WHERE id=?', currentEmail, users[0].id);

  const messages = [];
  const send = async (payload, id) => {
    messages.push({ id, ...safeMailMessage(payload, MAIL_FROM) });
    if (messages.length === 1) throw Object.assign(new Error('Synthetic SMTP rejection'), { responseCode: 421 });
    return { status: 'provider_accepted', providerId: 'capture-project-reminder' };
  };
  const notification = request => store.one('SELECT status,due_at,payload FROM notifications WHERE id=?', request.notificationId);
  assert.equal((await deliver(store, ready.notificationId, { send })).deferred, true);
  assert.equal(notification(ready).due_at, now + 60000);

  store.mutate(users[1], 'save-project', {
    courseId, requestId: randomUUID(), title: '테스트 프로젝트',
    audience: '테스트 대상', solution: '테스트 해결책', question: '테스트 질문',
  }, origin);
  store.replaceOfficialRoster(teacher, courseId, roster.filter((_, index) => index !== 2));
  store.mutate(teacher, 'manage-student', { courseId, studentId: users[3].id, disposition: 'suspend', reason: '가상 시험' });

  now += 59999;
  assert.equal((await processMailJobs(store, { send })).sent, 0);
  assert.equal(messages.length, 1);
  for (const cancelled of [registered, offRoster, suspended]) {
    assert.equal(notification(cancelled).status, 'cancelled');
    assert.equal(notification(cancelled).payload, null);
  }
  now += 1;
  assert.equal((await processMailJobs(store, { send })).sent, 1);
  assert.equal(notification(ready).status, 'provider_accepted');
  const staffMail = (await listFacilitatorMail(store, teacher, { courseId, channel: 'staff' })).rows;
  assert.equal(staffMail.find(row => row.id === ready.notificationId)?.recipient_email, currentEmail);
  assert.equal((await listFacilitatorMail(store, teacher, { courseId, channel: 'student' })).rows.length, 0);
  assert.equal(remind(users[0], requestId).notificationId, ready.notificationId);
  await processMailJobs(store, { send });
  assert.equal(store.mailQuota().used, 2);
  assert.equal(messages.length, 2);

  for (const message of messages) {
    assert.equal(message.id, ready.notificationId);
    assert.equal(message.to, currentEmail);
    assert.deepEqual(message.envelope.to, [currentEmail]);
    assert.equal(message.replyTo, REPORT_EMAIL);
    assert.equal(message.cc, undefined);
    assert.equal(message.bcc, undefined);
    const link = new URL(message.text.match(/https:\/\/\S+/)?.[0]);
    assert.equal(link.origin, origin);
    assert.equal(link.pathname, '/');
    assert.equal(link.searchParams.get('course'), courseId);
    assert.equal(link.searchParams.get('view'), 'mine');
    const content = message.subject + '\n' + message.text;
    for (const [index, student] of users.entries()) {
      for (const value of [student.id, student.email, roster[index].studentNumber, roster[index].name]) {
        assert.equal(content.includes(value), false);
      }
    }
  }
});
