import assert from 'node:assert/strict';
import test from 'node:test';
import { isLinkableFeedback, openDraft, restoreProjectDraft } from '../lib/draft-session.mjs';
import { classFixture } from './class-fixture.mjs';

function localDrafts() {
  const items = new Map();
  return {
    get: key => JSON.parse(items.get(key) ?? 'null'),
    set: (key, value) => items.set(key, JSON.stringify(value)),
    remove: key => items.delete(key),
  };
}

const comment = { content: '처음 사용하는 학생이라면 예시 한 건을 직접 수정한 뒤 제출할 수 있는 안내가 있으면 좋겠습니다.', tag: '기타', role: 'user' };
const project = { title: '실습용', audience: '학생', solution: '체험', question: '어떤 점을 고칠까요?', changelog: '의견 반영', feedbackIds: [] };

test('retrying after a lost response creates one comment, one notification and one project', t => {
  const { s, courseId, users } = classFixture(2);
  t.after(() => s.close());
  const storage = localDrafts();
  for (const [action, fields, target] of [
    ['feedback', comment, { projectId: 'p-0', version: 1 }],
    ['save-project', project, {}],
  ]) {
    const send = draft => s.mutate(users[1], action, { courseId, ...target, ...fields, requestId: draft.begin(fields) });
    const first = send(openDraft(storage, action));
    const resumed = openDraft(storage, action);
    assert.deepEqual(resumed.fields, fields);
    resumed.save({ ...fields });
    const id = storage.get(action).requestId;
    assert.deepEqual(send(resumed), first);
    resumed.complete(id);
    assert.equal(storage.get(action), null);
    assert.notEqual(resumed.begin(fields), id);
  }
  assert.equal(s.one('SELECT COUNT(*) n FROM feedbacks').n, 1);
  assert.equal(s.one('SELECT COUNT(*) n FROM notifications').n, 1);
  assert.equal(s.one('SELECT COUNT(*) n FROM projects').n, 3);
});

test('changes to role, content, tag or draft scope do not reuse a pending request', () => {
  const storage = localDrafts();
  const key = 'student-A:course:project:1:root';
  const requestId = openDraft(storage, key).begin(comment);
  assert.deepEqual(storage.get(key), { ...comment, requestId });
  for (const other of ['student-B:course:project:1:root', 'student-A:course:project:2:root', 'student-A:course:project:1:reply']) {
    assert.notEqual(openDraft(storage, other).begin(comment), requestId);
  }
  for (const change of [{ role: 'coach' }, { content: '추가 내용' }, { tag: '아이디어 제안' }]) {
    const previous = openDraft(storage, key).begin(comment);
    assert.notEqual(openDraft(storage, key).begin({ ...comment, ...change }), previous);
  }
});

test('a delayed response and form reset preserve a newer draft in another tab', () => {
  const storage = localDrafts(), first = openDraft(storage, 'reply');
  const requestId = first.begin(comment);
  const newer = { ...comment, content: '두 번째 답글 초안' };
  openDraft(storage, 'reply').save(newer);
  const reset = { content: '', tag: '기타', role: '' };
  first.complete(requestId, reset);
  first.save({ ...reset });
  assert.deepEqual(storage.get('reply'), newer);
});

test('a restored project can be published after linked feedback is hidden or deleted', t => {
  const { s, courseId, users, feedback } = classFixture(2);
  t.after(() => s.close());
  const storage = localDrafts();
  const ids = [0, 1, 2].map(n => feedback(1, 0, n).feedbackId);
  const requestId = openDraft(storage, 'project').begin({ ...project, feedbackIds: ids });
  s.run('UPDATE feedbacks SET hidden=1 WHERE id=?', ids[1]);
  s.run('UPDATE feedbacks SET deleted=1 WHERE id=?', ids[2]);
  const visible = s.snapshot(users[0], courseId, 'p-0').detail.feedbacks.filter(isLinkableFeedback);
  const draft = openDraft(storage, 'project');
  const { fields, removed } = restoreProjectDraft(project, draft.fields, visible);
  assert.equal(removed, 2);
  assert.deepEqual(fields, { ...project, feedbackIds: [ids[0]] });
  const retry = draft.begin(fields);
  assert.notEqual(retry, requestId);
  const saved = s.mutate(users[0], 'save-project', { courseId, projectId: 'p-0', baseVersion: 1, ...fields, requestId: retry });
  assert.equal(saved.version, 2);
  assert.deepEqual(s.snapshot(users[0], courseId, 'p-0').detail.versions[0].feedbackIds, [ids[0]]);
});
