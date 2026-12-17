import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { classFixture } from './class-fixture.mjs';

test('short replies and owner memos edit with the same boundaries as creation', t => {
  const { s: store, users: [owner, peer], courseId, feedback } = classFixture(2);
  t.after(() => store.close());
  const topLevel = feedback(1, 0);
  const post = (content, parentId) => store.mutate(owner, 'feedback', {
    courseId, projectId: 'p-0', version: 1, content, parentId, requestId: randomUUID(),
  }).feedbackId;
  const edit = (user, feedbackId, content) => store.mutate(user, 'edit-feedback', { courseId, feedbackId, content });
  const saved = id => store.one('SELECT content FROM feedbacks WHERE id=?', id).content;
  const reply = post('고마워요', topLevel.feedbackId);
  const memo = post('메모');

  for (const id of [reply, memo]) {
    edit(owner, id, '  고맙습니다  ');
    assert.equal(saved(id), '고맙습니다');
    assert.throws(() => edit(owner, id, ' \n '), { status: 400 });
    assert.throws(() => edit(owner, id, '가'.repeat(1001)), { status: 400 });
    assert.equal(saved(id), '고맙습니다');
  }

  assert.throws(() => edit(peer, topLevel.feedbackId, '가'.repeat(24)), { status: 400 });
  edit(peer, topLevel.feedbackId, '가'.repeat(25));
  assert.equal(saved(topLevel.feedbackId), '가'.repeat(25));
});

test('a will-incorporate review remains a plan until a version explicitly links it', t => {
  const { s: store, users: [owner], courseId, feedback } = classFixture(2);
  t.after(() => store.close());
  const { feedbackId } = feedback(1, 0);
  store.mutate(owner, 'review', { courseId, feedbackId, review: 'accept', reason: '다음 버전에 고려할 제안입니다.' });

  const read = () => store.snapshot(owner, courseId, 'p-0').detail.feedbacks.find(row => row.id === feedbackId);
  const update = (baseVersion, feedbackIds = []) => store.mutate(owner, 'save-project', {
    courseId, projectId: 'p-0', baseVersion, requestId: randomUUID(),
    title: '가상 프로젝트', audience: '대상', solution: '해결안', question: '궁금한 점',
    changelog: '요청한 영역을 구체적으로 설명했어요.', feedbackIds,
  });

  assert.equal(read().review, 'accept');
  assert.deepEqual(read().linkedVersions, []);
  update(1);
  assert.deepEqual(read().linkedVersions, []);
  update(2, [feedbackId]);
  assert.deepEqual(read().linkedVersions, [3]);
});
