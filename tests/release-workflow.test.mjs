import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareRelease, runRelease, validateReleaseHistory } from '../scripts/release.mjs';

function note(id) {
  return { id, copy: { ko: ['제목', '안내'], en: ['Title', 'Description'], zh: ['标题', '说明'] } };
}

const initial = [{ version: '0.6.9', date: '2026-11-17', entries: [note('first-release')] }];
const change = [note('new-release')];
const seoulMidnight = new Date('2026-12-01T15:00:00Z');

test('increments the canonical semver and applies the Korea calendar date', () => {
  for (const [bump, version] of [['major', '1.0.0'], ['minor', '0.7.0'], ['patch', '0.6.10']]) {
    assert.deepEqual(prepareRelease(initial, bump, change, seoulMidnight), [
      { version, date: '2026-12-02', entries: change },
      ...initial,
    ]);
  }
  const beforeMidnight = new Date(seoulMidnight.valueOf() - 1);
  assert.equal(prepareRelease(initial, 'patch', change, beforeMidnight)[0].date, '2026-12-01');
});

test('rejects invalid dates, versions, ordering, locales, and repeated IDs', () => {
  assert.throws(() => validateReleaseHistory([{ ...initial[0], date: '2026-02-30' }]), /날짜/);
  assert.throws(() => validateReleaseHistory([{ ...initial[0], version: '00.6.9' }]), /major\.minor\.patch/);
  assert.throws(() => validateReleaseHistory([...initial, { ...initial[0], entries: change }]), /정렬/);
  assert.throws(() => validateReleaseHistory([
    ...initial, { version: '0.5.0', date: '2026-11-18', entries: change },
  ]), /정렬/);
  assert.throws(() => prepareRelease(initial, 'other', change, seoulMidnight), /사용법/);
  assert.throws(() => prepareRelease(initial, 'patch', [note('first-release'), ...change], seoulMidnight), /동일한 항목 ID/);
  assert.throws(() => prepareRelease(initial, 'patch', [...change, ...change], seoulMidnight), /동일한 항목 ID/);
  assert.throws(() => prepareRelease(initial, 'patch', [{ id: 'bad-id', copy: { ko: ['', '안내'] } }], seoulMidnight), /ko, en, zh/);
  assert.throws(() => prepareRelease(initial, 'patch', [note('Invalid ID')], seoulMidnight), /id와 copy/);
});

async function workflowFiles(t, notes = change) {
  const directory = await mkdtemp(join(tmpdir(), 'nosy-parker-release-test-'));
  const manifestPath = join(directory, 'releases.json');
  const draftPath = join(directory, 'release-draft.json');
  const notesPath = join(directory, 'notes.json');
  t.after(async () => {
    await Promise.all([manifestPath, draftPath, notesPath].map(path => rm(path, { force: true })));
    await rmdir(directory);
  });
  await Promise.all([
    writeFile(manifestPath, JSON.stringify(initial)),
    writeFile(notesPath, JSON.stringify(notes)),
  ]);
  return { manifestPath, draftPath, notesPath };
}

test('prepares on day one, publishes on day two, and deduplicates on day three', async t => {
  const { manifestPath, draftPath, notesPath } = await workflowFiles(t);
  const options = { manifestPath, draftPath, now: new Date(seoulMidnight.valueOf() - 1) };
  const args = ['minor', notesPath];
  let calls = 0;
  async function deploy() {
    calls++;
    const history = JSON.parse(await readFile(manifestPath, 'utf8'));
    assert.equal(history[0].date, '2026-12-02');
    assert.equal(JSON.parse(await readFile(draftPath, 'utf8')).version, '0.7.0');
  }

  assert.deepEqual(await runRelease([...args, '--prepare-only'], { ...options, deploy }), {
    version: '0.7.0', date: '2026-12-01', reused: false, deployed: false,
  });
  assert.equal(calls, 0);
  const preview = await readFile(manifestPath, 'utf8');
  const draft = await readFile(draftPath, 'utf8');
  assert.deepEqual(await runRelease(['--check'], options), { version: '0.7.0', checked: true });
  await assert.rejects(runRelease(args, {
    ...options,
    deploy: async () => {
      calls++;
      await assert.rejects(runRelease([...args, '--prepare-only'], options), /다른 릴리스 작업/);
      throw new Error('Simulated deployment failure');
    },
  }), /v0\.7\.0.*다시 실행/);
  assert.equal(await readFile(manifestPath, 'utf8'), preview);
  assert.equal(await readFile(draftPath, 'utf8'), draft);

  assert.deepEqual(await runRelease(args, { ...options, now: seoulMidnight, deploy }), {
    version: '0.7.0', date: '2026-12-02', reused: true, deployed: true,
  });
  const published = await readFile(manifestPath, 'utf8');
  await assert.rejects(readFile(draftPath, 'utf8'), { code: 'ENOENT' });

  const later = new Date('2026-12-03T00:00:00Z');
  assert.deepEqual(await runRelease(args, { ...options, now: later, deploy }), {
    version: '0.7.0', date: '2026-12-02', reused: true, deployed: false, published: true,
  });
  assert.equal(calls, 2);
  assert.equal(await readFile(manifestPath, 'utf8'), published);
});

test('can explicitly stage a pre-numbered unreleased history entry without incrementing it', async t => {
  const { manifestPath, draftPath, notesPath } = await workflowFiles(t, initial[0].entries);
  const deploy = t.mock.fn(async () => {});
  const options = { manifestPath, draftPath, now: seoulMidnight, deploy };
  const stage = await runRelease(['--stage-current'], options);
  assert.equal(stage.version, initial[0].version);
  assert.equal(stage.date, initial[0].date);
  assert.equal(deploy.mock.callCount(), 0);
  assert.equal(JSON.parse(await readFile(draftPath, 'utf8')).version, initial[0].version);
  const revised = [{ ...initial[0].entries[0], copy: { ...initial[0].entries[0].copy, ko: ['제목', '검토 후 수정한 안내'] } }];
  await writeFile(manifestPath, JSON.stringify([{ ...initial[0], entries: revised }]));
  await writeFile(notesPath, JSON.stringify(revised));
  await assert.rejects(runRelease(['patch', notesPath], options), /배포를 기다리는 릴리스/);
  await runRelease(['--stage-current'], options);
  const publish = await runRelease(['patch', notesPath], options);
  assert.equal(publish.version, initial[0].version);
  assert.equal(publish.date, '2026-12-02');
  assert.equal(deploy.mock.callCount(), 1);
});
