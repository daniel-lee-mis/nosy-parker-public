import assert from 'node:assert/strict';
import test from 'node:test';
import { REPORT_EMAIL } from '../lib/evolution.mjs';
import { safeMailMessage } from '../lib/mail-content.mjs';
import { processMailJobs } from '../lib/mail-jobs.mjs';
import { deliver } from '../lib/mail.mjs';
import { MAIL_FROM } from '../lib/store.mjs';
import { classFixture } from './class-fixture.mjs';

test('student number correction alerts notify only the faculty inbox and retry safely', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { s: store, users: [student], courseId } = classFixture(1);
  t.after(() => store.close());
  const origin = 'https://correction.example.test';
  const identity = store.one('SELECT student_number FROM profiles WHERE id=?', student.id);
  const nickname = store.one('SELECT nickname FROM memberships WHERE user_id=? AND course_id=?', student.id, courseId).nickname;
  const body = { courseId, requestedNumber: '202600101', reason: '메일에 포함되면 안 되는 테스트 정정 사유' };

  const request = store.requestStudentNumberCorrection(student, body, origin);
  assert.ok(request.notificationId);
  assert.equal(store.requestStudentNumberCorrection(student, body, origin).notificationId, undefined);
  const queueItem = () => store.one('SELECT * FROM notifications WHERE id=?', request.notificationId);
  assert.equal(queueItem().recipient_id, 'teacher');
  assert.match(queueItem().event_key, /^student-number-correction\//);
  assert.equal(queueItem().payload.includes(body.reason), false);
  assert.equal(store.one("SELECT count(*) n FROM notifications WHERE type='student-number-correction'").n, 1);

  let attempts = 0;
  const send = async payload => {
    const message = safeMailMessage(payload, MAIL_FROM);
    assert.equal(message.to, REPORT_EMAIL);
    assert.deepEqual(message.envelope.to, [REPORT_EMAIL]);
    assert.equal(message.cc, undefined);
    assert.equal(message.bcc, undefined);
    const content = [message.subject, message.text].join('\n');
    for (const sensitive of [identity.student_number, body.requestedNumber, body.reason, student.email, nickname]) {
      assert.equal(content.includes(sensitive), false);
    }
    const link = new URL(message.text.match(/https:\/\/\S+/)?.[0]);
    assert.equal(link.origin, origin);
    assert.equal(link.searchParams.get('view'), 'admin');
    assert.equal(link.searchParams.get('course'), courseId);
    assert.equal(link.hash, '#official-issues');
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('Synthetic SMTP rejection'), { responseCode: 421 });
    return { status: 'provider_accepted', providerId: 'capture-correction-notification' };
  };

  assert.equal((await deliver(store, request.notificationId, { send })).deferred, true);
  assert.equal(queueItem().status, 'pending');
  assert.equal(queueItem().due_at, now + 60000);

  now += 59999;
  await processMailJobs(store, { send });
  assert.equal(attempts, 1);
  now += 1;
  assert.equal((await processMailJobs(store, { send })).sent, 1);
  assert.equal(queueItem().status, 'provider_accepted');
  assert.equal(queueItem().attempts, 2);
  await processMailJobs(store, { send });
  await deliver(store, request.notificationId, { send });
  assert.equal(attempts, 2);
});
