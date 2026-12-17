import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createRemoteStore } from '../lib/cloud-domain/store.mjs';
import { migrateCloudProjectVersionLinks } from '../lib/cloud-runtime.mjs';
import { studentSnapshot } from '../lib/cloud-snapshot.mjs';
import { postgresDriver } from '../lib/postgres-driver.mjs';
import { migrateLocalProjectVersionLinks, PROJECT_VERSION_LINKS_MIGRATION } from '../lib/project-migration.mjs';
import { classFixture } from './class-fixture.mjs';

const legacyReference = 'https://notes.example.test/legacy';
const firstMvp = 'https://demo.example.test/first';
const firstGitHub = 'https://github.example.test/team/project';

async function verifyVersionLinks(store, owner, courseId, getSnapshot) {
  const save = links => store.mutate(owner, 'save-project', {
    courseId, requestId: randomUUID(), title: '가상 프로젝트', audience: '대상', solution: '해결안', question: '질문', ...links,
  });
  for (const field of ['mvpUrl', 'githubUrl', 'reference']) {
    await assert.rejects(async () => save({ [field]: 'ftp://files.example.test' }), { status: 400 });
  }
  await assert.rejects(async () => save({ mvpUrl: '/relative' }), { status: 400 });
  await assert.rejects(async () => save({ mvpUrl: `https://demo.example.test/${'x'.repeat(2001)}` }), { status: 400 });
  const { projectId, version } = await save({ mvpUrl: ` ${firstMvp} `, githubUrl: firstGitHub, reference: legacyReference });
  assert.equal(version, 1);
  await save({ projectId, baseVersion: 1, changelog: '발표용 참고 링크를 수정했습니다.', mvpUrl: '', reference: 'http://notes.example.test/revised' });

  const result = await getSnapshot(projectId);
  assert.equal(result.detail.selectedVersion, 2);
  assert.deepEqual(result.detail.versions.map(({ version: v, mvpUrl, githubUrl, reference }) => [v, mvpUrl, githubUrl, reference]), [
    [2, '', firstGitHub, 'http://notes.example.test/revised'],
    [1, firstMvp, firstGitHub, legacyReference],
  ]);
  await store.run('UPDATE projects SET hidden=1 WHERE id=?', projectId);
  const hidden = await getSnapshot(projectId);
  assert.ok(hidden.detail.versions.every(({ mvpUrl, githubUrl, reference }) => !mvpUrl && !githubUrl && !reference));
}

test('SQLite stores distinct project links per version and retains links omitted by older callers', async t => {
  const { s: store, users: [owner], courseId } = classFixture(1);
  t.after(() => store.close());
  await verifyVersionLinks(store, owner, courseId, projectId => store.snapshot(owner, courseId, projectId));
});

test('the SQLite additive migration preserves the existing reference URL and defaults both new slots', t => {
  const { s: store } = classFixture(1);
  t.after(() => store.close());
  store.run('UPDATE versions SET reference=? WHERE id=?', legacyReference, 'v-0');
  store.run('DELETE FROM schema_migrations WHERE id=?', PROJECT_VERSION_LINKS_MIGRATION);
  store.db.exec('ALTER TABLE versions DROP COLUMN mvp_url;ALTER TABLE versions DROP COLUMN github_url');
  migrateLocalProjectVersionLinks(store.db);
  migrateLocalProjectVersionLinks(store.db);
  assert.deepEqual(
    { ...store.one('SELECT reference,mvp_url,github_url FROM versions WHERE id=?', 'v-0') },
    { reference: legacyReference, mvp_url: '', github_url: '' },
  );
  assert.equal(store.one('SELECT count(*) n FROM schema_migrations WHERE id=?', PROJECT_VERSION_LINKS_MIGRATION).n, 1);
});

test('the PostgreSQL additive migration leaves earlier links intact and is safe to rerun', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public;
    CREATE TABLE schema_migrations(id text PRIMARY KEY,applied_at bigint NOT NULL);
    CREATE TABLE versions(id text PRIMARY KEY,reference text NOT NULL);`);
  await db.query('INSERT INTO versions(id,reference) VALUES($1,$2)', ['legacy', legacyReference]);
  await migrateCloudProjectVersionLinks(db);
  await migrateCloudProjectVersionLinks(db);
  const { rows } = await db.query('SELECT reference,mvp_url,github_url FROM versions WHERE id=$1', ['legacy']);
  assert.deepEqual(rows, [{ reference: legacyReference, mvp_url: '', github_url: '' }]);
});

test('the PostgreSQL fast snapshot shows the same version links as the domain snapshot', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE SCHEMA course_workspace; SET search_path TO course_workspace,public');
  const store = await createRemoteStore(postgresDriver(db), { seed: true });
  await db.exec('ALTER TABLE profiles ADD COLUMN IF NOT EXISTS mail_default BIGINT NOT NULL DEFAULT 1');
  const owner = await store.session((await store.login('student-0')).token);
  await store.saveStudentNumber(owner, { studentNumber: '202600001' });
  const courseId = 'demo-design-lab';

  await verifyVersionLinks(store, owner, courseId, async projectId => {
    const fast = await studentSnapshot(db, owner, courseId, projectId);
    const domain = await store.snapshot(owner, courseId, projectId);
    assert.deepEqual(fast.detail.versions, domain.detail.versions);
    return fast;
  });
});
