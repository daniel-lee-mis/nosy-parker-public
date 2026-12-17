import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const releasePath = fileURLToPath(new URL('../lib/releases.json', import.meta.url));
const localDraftPath = fileURLToPath(new URL('../artifacts/release-draft.json', import.meta.url));
const bumps = ['major', 'minor', 'patch'];
const locales = ['ko', 'en', 'zh'];
const seoulDate = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
});
const usage = '사용법: npm run release -- <major|minor|patch> <변경 내용 JSON 파일> [--prepare-only]';

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function versionParts(version) {
  if (typeof version !== 'string' || version.trim() !== version ||
      !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('버전은 앞자리 0 없는 major.minor.patch 형식이어야 합니다.');
  }
  return version.split('.').map(BigInt);
}

function compareVersions(a, b) {
  const difference = a.findIndex((part, index) => part !== b[index]);
  return difference < 0 ? 0 : a[difference] > b[difference] ? 1 : -1;
}

function isoDay(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.trim() !== date) return false;
  const value = new Date(date);
  return !Number.isNaN(value.valueOf()) && value.toISOString().slice(0, 10) === date;
}

function koreaDay(now) {
  const parts = Object.fromEntries(seoulDate.formatToParts(now).map(({ type, value }) => [type, value]));
  return [parts.year.padStart(4, '0'), parts.month, parts.day].join('-');
}

function validateEntries(entries, seen) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('변경 내용은 항목이 하나 이상 있는 JSON 배열이어야 합니다.');
  }
  for (const entry of entries) {
    if (!exactKeys(entry, ['id', 'copy']) || typeof entry.id !== 'string' ||
        entry.id.trim() !== entry.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) {
      throw new Error('변경 내용 항목에는 소문자·숫자·하이픈으로 된 id와 copy가 필요합니다.');
    }
    if (seen.has(entry.id)) throw new Error('기존 릴리스 또는 이번 변경 내용에 동일한 항목 ID가 있습니다.');
    seen.add(entry.id);
    if (!exactKeys(entry.copy, locales) || !locales.every(locale => {
      const pair = entry.copy[locale];
      return Array.isArray(pair) && pair.length === 2 &&
        [pair[0], pair[1]].every(value => typeof value === 'string' && value.trim());
    })) {
      throw new Error('변경 내용에는 ko, en, zh별로 비어 있지 않은 제목과 설명이 필요합니다.');
    }
  }
}

export function validateReleaseHistory(history) {
  if (!Array.isArray(history) || history.length === 0) {
    throw new Error('릴리스 기록은 버전이 하나 이상 있는 JSON 배열이어야 합니다.');
  }
  const seen = new Set();
  let previousDate;
  let previousVersion;
  for (const release of history) {
    if (!exactKeys(release, ['version', 'date', 'entries']) || !isoDay(release.date)) {
      throw new Error('릴리스마다 버전, 유효한 YYYY-MM-DD 날짜, 변경 내용이 필요합니다.');
    }
    const version = versionParts(release.version);
    if (previousVersion && (compareVersions(previousVersion, version) <= 0 || previousDate < release.date)) {
      throw new Error('릴리스는 최신 버전과 날짜부터 정렬되어야 합니다.');
    }
    validateEntries(release.entries, seen);
    previousDate = release.date;
    previousVersion = version;
  }
  return history;
}

export function prepareRelease(history, bump, entries, now = new Date()) {
  const increment = bumps.indexOf(bump);
  if (increment < 0) throw new Error(usage);
  validateReleaseHistory(history);
  validateEntries(entries, new Set());
  if (isDeepStrictEqual(history[0].entries, entries)) return history;

  const version = versionParts(history[0].version)
    .map((part, index) => index < increment ? part : index === increment ? part + 1n : 0n)
    .join('.');
  const date = koreaDay(now);
  return validateReleaseHistory([{ version, date, entries }, ...history]);
}

async function readJson(path, label) {
  try {
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${label} JSON을 읽을 수 없습니다. 파일 경로와 형식을 확인해 주세요.`);
  }
}

async function withReleaseLock(path, run) {
  const identity = createHash('sha256').update(await realpath(path)).digest('hex').slice(0, 16);
  const lockPath = join(tmpdir(), `pro-chamgyeon-release-${identity}.lock`);
  let lock;
  try {
    lock = await open(lockPath, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`다른 릴리스 작업이 진행 중이거나 잠금 파일이 남아 있습니다. ${lockPath}`);
    throw error;
  }
  try {
    await lock.writeFile(String(process.pid));
    return await run();
  } finally {
    try {
      await lock.close();
    } finally {
      await rm(lockPath, { force: true });
    }
  }
}

async function writeJson(path, value) {
  const pending = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(pending, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    await rename(pending, path);
  } finally {
    await rm(pending, { force: true });
  }
}

function draftSignature({ version, entries }) {
  const copy = entries.map(entry => [entry.id, ...locales.map(locale => entry.copy[locale])]);
  return { version, fingerprint: createHash('sha256').update(JSON.stringify(copy)).digest('hex') };
}

async function readDraft(path) {
  try {
    const draft = JSON.parse(await readFile(path, 'utf8'));
    if (!exactKeys(draft, ['version', 'fingerprint']) || typeof draft.fingerprint !== 'string' ||
        draft.fingerprint.length !== 64 || !/^[a-f0-9]+$/.test(draft.fingerprint)) {
      throw new Error('Invalid release draft');
    }
    versionParts(draft.version);
    return draft;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('준비된 릴리스 기록을 읽을 수 없습니다. 로컬 준비 기록 파일을 확인해 주세요.');
  }
}

async function deployProduction() {
  const scope = process.env.VERCEL_SCOPE?.trim();
  if (!scope) throw new Error('직접 운영 배포하려면 VERCEL_SCOPE에 연결할 Vercel 팀 또는 계정 슬러그를 지정해 주세요.');
  const linkedProject = join(projectRoot, '.vercel', 'project.json');
  await access(linkedProject).catch(() => {
    throw new Error('먼저 Vercel CLI에서 배포 대상을 확인하고 현재 폴더를 프로젝트에 연결해 주세요.');
  });
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw new Error('운영 배포는 npm run release 명령으로 실행해 주세요.');
  const npx = join(dirname(npmCli), 'npx-cli.js');
  await access(npx);
  const result = spawnSync(process.execPath, [
    npx, '--yes', '--package', 'vercel', 'vercel', 'deploy', '--prod', '--yes', '--scope', scope,
  ], { cwd: projectRoot, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error('Vercel 운영 배포가 완료되지 않았습니다.');
}

export async function runRelease(args, {
  manifestPath = releasePath,
  draftPath = manifestPath === releasePath ? localDraftPath : `${manifestPath}.draft.json`,
  now,
  deploy = deployProduction,
} = {}) {
  if (args.length === 1 && args[0] === '--check') {
    const history = validateReleaseHistory(await readJson(manifestPath, '릴리스 기록'));
    return { version: history[0].version, checked: true };
  }
  const stageCurrent = args.length === 1 && args[0] === '--stage-current';
  const [bump, notesPath, option] = args;
  if (!stageCurrent && (!bumps.includes(bump) || !notesPath || notesPath.startsWith('--') ||
      args.length > 3 || (option !== undefined && option !== '--prepare-only'))) {
    throw new Error(usage);
  }
  const entries = stageCurrent ? null : await readJson(notesPath, '변경 내용');
  return withReleaseLock(manifestPath, async () => {
    const history = await readJson(manifestPath, '릴리스 기록');
    const prepared = stageCurrent ? validateReleaseHistory(history) : prepareRelease(history, bump, entries, now ?? new Date());
    const { version } = prepared[0];
    const reused = prepared === history;
    const signature = draftSignature(prepared[0]);
    const draft = await readDraft(draftPath);
    const sameDraft = isDeepStrictEqual(draft, signature);
    if (draft && !sameDraft && !(stageCurrent && draft.version === version)) {
      throw new Error('배포를 기다리는 릴리스가 있습니다. 준비한 변경 내용으로 다시 실행해 주세요.');
    }
    const pending = Boolean(draft || stageCurrent || !reused);
    if (!pending) return { version, date: prepared[0].date, reused: true, deployed: false, published: true };
    if (!sameDraft) {
      await mkdir(dirname(draftPath), { recursive: true });
      await writeJson(draftPath, signature);
    }

    const prepareOnly = stageCurrent || option === '--prepare-only';
    const date = prepareOnly ? prepared[0].date : koreaDay(now ?? new Date());
    const ready = date === prepared[0].date
      ? prepared
      : validateReleaseHistory([{ ...prepared[0], date }, ...prepared.slice(1)]);
    if (ready !== history) await writeJson(manifestPath, ready);
    if (prepareOnly) return { version, date, reused, deployed: false };
    try {
      await deploy();
    } catch (error) {
      throw new Error(`v${version} 기록이 준비되어 있습니다. 운영 배포를 완료하지 못했습니다. 같은 변경 내용으로 다시 실행할 수 있습니다.`, { cause: error });
    }
    await rm(draftPath, { force: true });
    return { version, date, reused, deployed: true };
  });
}

if (import.meta.main) {
  try {
    const result = await runRelease(process.argv.slice(2));
    if (result.checked) console.log(`릴리스 기록 확인 v${result.version}`);
    else {
      const label = result.deployed ? '운영 배포 완료' : result.published ? '이미 배포된 릴리스' : '릴리스 기록 준비 완료';
      console.log(`${label} v${result.version} · ${result.date} (한국 시간)`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : '릴리스 작업을 완료하지 못했습니다.');
    if (error instanceof Error && error.cause instanceof Error) console.error(error.cause.message);
    process.exitCode = 1;
  }
}
