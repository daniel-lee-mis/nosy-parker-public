import assert from 'node:assert/strict';

function readInvite(row) {
  assert.ok(row?.invite_code, 'The fixture must seed its own demo invitation.');
  return row.invite_code;
}

export function demoInvite(store, courseId) {
  const row = store.one('SELECT invite_code FROM courses WHERE id=?', courseId);
  return row instanceof Promise ? row.then(readInvite) : readInvite(row);
}
