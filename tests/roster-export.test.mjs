import assert from 'node:assert/strict';
import test from 'node:test';
import { readSheet } from 'read-excel-file/universal';
import { strFromU8, unzipSync } from 'fflate';
import { createRosterWorkbook } from '../lib/roster-export.mjs';

test('roster export preserves typed IDs, counts, and project details without email or formulas', async () => {
  const matched = {
    studentNumber: '000000123', name: '가상 학생', department: '가상학과',
    nickname: '=문자 닉네임', status: 'matched', projectCount: 1,
    email: 'roster-test@example.invalid',
    activity: {
      feedbackCount: 0, helpfulReceived: 2,
      projects: [{ title: '+문자 제목 & 사례', version: 3, hidden: true, archived: false }],
    },
  };
  const workbook = await createRosterWorkbook({
    rows: [
      matched,
      {
        studentNumber: '000000321', name: '미연결 학생', department: '가상학과',
        nickname: null, status: 'no-account', projectCount: null, activity: null,
      },
    ],
    unmatchedAccounts: [
      {
        studentNumber: '000000999', nickname: '명단 밖 학생', status: 'left',
        activity: { feedbackCount: 4, helpfulReceived: 0, projects: [{ title: '예시', version: 1, archived: true }] },
      },
      { studentNumber: null, nickname: '학번 미등록', status: 'active', activity: null },
    ],
  });

  const [official, projects, unmatched] = await Promise.all([
    readSheet(workbook, '수강생명단'), readSheet(workbook, '프로젝트'), readSheet(workbook, '확인 필요'),
  ]);
  assert.deepEqual(official[0].slice(0, 3), ['학번', '성명', '학과']);
  assert.deepEqual(official[1], ['000000123', '가상 학생', '가상학과', '=문자 닉네임', '활성 계정 일치', 1, 0, 2]);
  assert.deepEqual(official[2], ['000000321', '미연결 학생', '가상학과', null, '일치 계정 없음', null, null, null]);
  assert.deepEqual(projects[1], ['000000123', '가상 학생', '=문자 닉네임', '활성 계정 일치', '+문자 제목 & 사례', 3, '숨김']);
  assert.deepEqual(projects[2], ['000000999', null, '명단 밖 학생', '공식 명단 밖 계정', '예시', 1, '보관']);
  assert.deepEqual(unmatched[1], ['000000999', '명단 밖 학생', '탈퇴 처리', 1, 4, 0]);
  assert.deepEqual(unmatched[2], [null, '학번 미등록', '참여 중', null, null, null]);

  const parts = unzipSync(new Uint8Array(await workbook.arrayBuffer()));
  const xml = Object.values(parts).map(bytes => strFromU8(bytes)).join('\n');
  assert.doesNotMatch(xml, /<f[\s>]|<hyperlink[\s>]|TargetMode="External"|roster-test@example\.invalid/);
});
