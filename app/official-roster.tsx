'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { OfficialActivity, OfficialIssuesReport, ReminderPreview, StudentNumberCorrectionReview } from '../lib/types';
import { useI18n } from './i18n';

export type RosterAction = (action: string, body?: Record<string, unknown>, refresh?: boolean,
  onError?: (message: string) => void) => Promise<any>;

const fileError = '1MB 이하의 .xlsx 파일을 선택해 주세요.';
export const accountStatusLabels: Record<string, string> = { active: '참여 중', suspended: '이용정지', left: '탈퇴 처리' };

export function RosterWorkbookActions({ courseId, hasRoster, busy, act, onReplace }: {
  courseId: string; hasRoster: boolean; busy: boolean; act: RosterAction; onReplace: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const fileId = useId();
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const running = useRef(false);
  const [edit, setEdit] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [operation, setOperation] = useState<'import' | 'export' | null>(null);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function choose(selected: File | null) {
    const invalid = selected && (!/\.xlsx$/i.test(selected.name) || !selected.size || selected.size > 1024 * 1024);
    setFile(invalid ? null : selected);
    setError(invalid ? fileError : '');
  }

  async function replace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || running.current || busy) return;
    running.current = true;
    setOperation('import');
    setError('');
    onReplace();
    try {
      const { readOfficialRosterWorkbook } = await import('../lib/roster-workbook.mjs');
      const rows = await readOfficialRosterWorkbook(file);
      if (!mounted.current) return;
      const result = await act('import-official-roster', { courseId, rows }, true, setError);
      if (result && mounted.current) {
        if (input.current) input.current.value = '';
        setFile(null);
        setEdit(false);
      }
    } catch (error) {
      if (mounted.current) setError(error instanceof Error ? error.message : '공식 명단 파일을 가져오지 못했습니다.');
    } finally {
      running.current = false;
      if (mounted.current) setOperation(null);
    }
  }

  async function download() {
    if (!hasRoster || running.current || busy) return;
    running.current = true;
    setOperation('export');
    setExportError('');
    try {
      const { downloadRosterWorkbook } = await import('../lib/roster-export.mjs');
      if (!mounted.current) return;
      const data = await act('activity-export', { courseId }, false, setExportError);
      if (data && mounted.current) await downloadRosterWorkbook(data);
    } catch {
      if (mounted.current) setExportError('활동 엑셀을 다운로드하지 못했습니다.');
    } finally {
      running.current = false;
      if (mounted.current) setOperation(null);
    }
  }

  const disabled = busy || operation !== null;
  return <div className="roster-workbook-tools">
    <div className="official-roster-actions">
      <button className="button compact" type="button" disabled={disabled} aria-expanded={edit} aria-controls={edit ? formId : undefined}
        onClick={() => { setEdit(!edit); setFile(null); setError(''); }}>
        <FileSpreadsheet size={16} aria-hidden="true"/>{t(edit ? '명단 편집 닫기' : hasRoster ? '공식 명단 편집' : '공식 명단 등록')}
      </button>
      <button className="button compact" type="button" disabled={disabled || !hasRoster} onClick={() => void download()}>
        <Download size={16} aria-hidden="true"/>{t('활동 엑셀 다운로드')}
      </button>
    </div>
    {operation === 'export' && <p role="status">{t('활동 엑셀을 준비하는 중입니다.')}</p>}
    {exportError && <p className="form-error" role="alert">{t(exportError)}</p>}
    {edit && <form id={formId} className="official-roster-import" onSubmit={replace}>
      <label htmlFor={fileId}>{t('엑셀 수강생 명단 (.xlsx)')}</label>
      <p id={fileId + '-help'} className="muted">{t(hasRoster
        ? '첫 번째 시트에 학번·성명·학과 열이 있는 1MB 이하 파일을 선택하세요. 업로드하면 현재 강의의 공식 명단을 교체합니다.'
        : '첫 번째 시트에 학번·성명·학과 열이 있는 1MB 이하 파일을 선택하세요.')}</p>
      <div className="official-roster-actions">
        <input id={fileId} ref={input} type="file" accept=".xlsx" disabled={disabled} aria-invalid={Boolean(error)}
          aria-describedby={fileId + '-help' + (error ? ' ' + fileId + '-error' : '')}
          onChange={event => choose(event.target.files?.[0] ?? null)}/>
        <button className="button primary" type="submit" disabled={!file || disabled}>{t(hasRoster ? '공식 명단 교체' : '공식 명단 등록')}</button>
      </div>
      {error && <p id={fileId + '-error'} className="form-error" role="alert">{t(error)}</p>}
      {operation === 'import' && <p role="status">{t('공식 명단을 확인하고 저장하는 중입니다.')}</p>}
    </form>}
  </div>;
}

function usePrivateRosterData<T>(request: (onError: (message: string) => void) => Promise<T | null>) {
  const sequence = useRef(0);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<T | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { sequence.current++; }, []);

  async function load() {
    const current = ++sequence.current;
    setOpen(true);
    setData(null);
    setPending(true);
    setError('');
    try {
      const result = await request(message => { if (current === sequence.current) setError(message); });
      if (current === sequence.current) setData(result);
    } finally {
      if (current === sequence.current) setPending(false);
    }
  }

  function toggle() {
    if (!open) { void load(); return; }
    sequence.current++;
    setOpen(false);
    setPending(false);
    setData(null);
    setError('');
  }
  return { open, data, pending, error, toggle, load };
}

export function ReminderPreviewPanel({ courseId, busy, act }: { courseId: string; busy: boolean; act: RosterAction }) {
  const { t, date } = useI18n();
  const panelId = useId();
  const { open, data, pending, error, toggle, load } = usePrivateRosterData<ReminderPreview>(
    onError => act('reminder-preview', { courseId }, false, onError));
  return <div className="official-roster-preview">
    <button className="button compact" type="button" disabled={!open && busy} aria-expanded={open}
      aria-controls={open ? panelId : undefined} onClick={toggle}>{t(open ? '수신자 미리보기 닫기' : '수신자 미리보기')}</button>
    {open && <div id={panelId} className="official-roster-panel">
      <p className="muted">{t('공식 명단과 활성 계정의 학번이 일치하고, 프로젝트 등록이 0건이며 계정에 이메일 주소가 등록된 학생을 조회합니다.')}</p>
      {pending && <p role="status">{t('메일 수신자를 확인하는 중입니다.')}</p>}
      {error && <div><p className="form-error" role="alert">{t(error)}</p><button className="button compact" type="button" disabled={busy}
        onClick={() => void load()}>{t('다시 시도')}</button></div>}
      {data && <>
        <p role="status">{t('대상 {0}명 · {1} 기준', { 0: data.recipients.length, 1: date(data.checkedAt) })}</p>
        {data.recipients.length ? <ul className="official-roster-list" aria-label={t('안내 메일 수신자')}
          tabIndex={data.recipients.length > 8 ? 0 : undefined}>
          {data.recipients.map(row => <li key={row.studentNumber}>
            <strong>{row.name} · {row.studentNumber}</strong>
            <span>{row.department} · {row.nickname}</span>
            <span>{row.email}</span>
          </li>)}
        </ul> : <p className="muted">{t('현재 조건에 해당하는 수신자가 없습니다.')}</p>}
      </>}
    </div>}
  </div>;
}

export function OfficialIssues({ courseId, activity, busy, act, onStudent }: {
  courseId: string; activity: OfficialActivity; busy: boolean; act: RosterAction; onStudent: (nickname: string) => void;
}) {
  const { t } = useI18n();
  const panelId = useId();
  const section = useRef<HTMLElement>(null);
  const { open, data, pending, error, toggle, load } = usePrivateRosterData<OfficialIssuesReport>(
    onError => act('official-issues', { courseId }, false, onError));
  const { noAccount, inactive, unmatched, corrections = 0 } = activity.issues;
  const hasIssues = activity.hasRoster && noAccount + inactive + unmatched > 0;
  useEffect(() => {
    if(window.location.hash==='#official-issues')section.current?.scrollIntoView({block:'start'});
  },[courseId]);
  return <section id="official-issues" ref={section} className="admin-section official-issues" aria-labelledby={panelId + '-title'}>
    <div className="section-heading">
      <h2 id={panelId + '-title'}>{t('확인 필요')}</h2>
      {(hasIssues || open) && <button className="button compact" type="button" disabled={!open && busy}
        aria-expanded={open} aria-controls={open ? panelId : undefined}
        onClick={toggle}>{t(open ? '확인 목록 접기' : '확인 목록 펼치기')}</button>}
    </div>
    {!activity.hasRoster && <p className="muted">{t('공식 명단을 등록하면 계정 대조 결과를 확인할 수 있습니다.')}</p>}
    <dl className="roster-stats" aria-label={t('확인할 항목 현황')}>
      <div><dt>{t('검토 대기 중인 학번 정정')}</dt><dd>
        <a href="#facilitator-inbox" aria-label={t('검토 대기 중인 학번 정정 {0}건 · 접수·검토로 이동',{0:corrections})}>
          {corrections}
        </a>
      </dd></div>
      {activity.hasRoster && <>
        <div><dt>{t('일치 계정 없음')}</dt><dd>{noAccount}</dd></div>
        <div><dt>{t('비활성 계정 일치')}</dt><dd>{inactive}</dd></div>
        <div><dt>{t('명단과 일치하지 않는 계정')}</dt><dd>{unmatched}</dd></div>
      </>}
    </dl>
    {open && <div id={panelId} className="official-roster-panel">
      {pending && <p role="status">{t('확인 목록을 가져오는 중입니다.')}</p>}
      {error && <div><p className="form-error" role="alert">{t(error)}</p><button className="button compact" type="button" disabled={busy}
        onClick={() => void load()}>{t('다시 시도')}</button></div>}
      {data && <>
        {(['no-account', 'inactive'] as const).map(status => {
          const rows = data.rows.filter(row => row.status === status);
          if (!rows.length) return null;
          const title = t(status === 'no-account' ? '일치 계정 없음' : '비활성 계정 일치');
          return <section key={status}>
            <h3>{title}</h3>
            <ul className="official-roster-list" aria-label={title} tabIndex={rows.length > 8 ? 0 : undefined}>
              {rows.map(row => <li key={row.studentNumber}>
                <strong>{row.name} · {row.studentNumber}</strong>
                <span>{row.department}</span>
                {row.nickname && <StudentLink nickname={row.nickname} busy={busy} onStudent={onStudent}/>}
              </li>)}
            </ul>
          </section>;
        })}
        {data.unmatchedAccounts.length > 0 && <section>
          <h3>{t('명단과 일치하지 않는 계정')}</h3>
          <ul className="official-roster-list" aria-label={t('명단과 일치하지 않는 계정')}
            tabIndex={data.unmatchedAccounts.length > 8 ? 0 : undefined}>
            {data.unmatchedAccounts.map(account => <li key={account.nickname}>
              <StudentLink nickname={account.nickname} busy={busy} onStudent={onStudent}/>
              <span>{account.studentNumber ?? t('계정에 학번이 없습니다.')}</span>
              <span>{t(accountStatusLabels[account.status] ?? '계정 상태 확인 필요')}</span>
            </li>)}
          </ul>
        </section>}
        {!data.rows.length && !data.unmatchedAccounts.length &&
          <p className="muted">{t('현재 확인할 항목이 없습니다.')}</p>}
      </>}
    </div>}
  </section>;
}

export function CorrectionReviewRow({ correction, courseId, busy, act, onStudent, onReviewed }: {
  correction: StudentNumberCorrectionReview; courseId: string; busy: boolean; act: RosterAction; onStudent: (nickname: string) => void;
  onReviewed: () => void;
}) {
  const { t, date } = useI18n();
  const running=useRef(false);
  const [decision,setDecision]=useState<'approve'|'reject'|null>(null);
  const [reviewing,setReviewing]=useState(false);
  const [error,setError]=useState('');
  const canApprove=correction.canApprove && Boolean(correction.officialName);
  const disabled=busy||reviewing;

  async function review() {
    if(!decision||disabled||running.current||correction.status!=='pending'||(decision==='approve'&&!canApprove))return;
    running.current=true;
    setReviewing(true);
    setError('');
    try {
      const result=await act('review-student-number-correction',{courseId,correctionId:correction.id,decision},true,setError);
      if(result)onReviewed();
    } finally {
      running.current=false;
      setReviewing(false);
    }
  }

  return <div className="number-correction-review">
    <StudentLink nickname={correction.nickname} busy={disabled} onStudent={onStudent}/>
    <dl className="number-correction-fields">
      <div><dt>{t('현재 등록된 학번')}</dt><dd>{correction.currentNumber??'—'}</dd></div>
      <div><dt>{t('정정할 학번')}</dt><dd>{correction.requestedNumber}</dd></div>
      <div><dt>{t('신청 학번의 공식 명단 정보')}</dt><dd>{correction.officialName
        ? [correction.officialName,correction.officialDepartment].filter(Boolean).join(' · ')
        : t('공식 명단에서 신청 학번을 찾지 못했습니다.')}</dd></div>
      <div><dt>{t('요청 일시')}</dt><dd>{date(correction.requestedAt)}</dd></div>
      <div className="number-correction-reason-detail">
        <dt>{t('정정 사유')}</dt>
        <dd className="student-number-correction-reason">{correction.reason||t('기록된 정정 사유가 없습니다.')}</dd>
      </div>
    </dl>
    {correction.status==='pending'&&<>
      {!canApprove&&<p className="muted">{t('승인하려면 공식 명단과 계정 등록 상태를 먼저 확인해 주세요.')}</p>}
      {decision&&<p>{t(decision==='approve'?'이 요청을 승인하면 학생 계정의 학번이 바뀝니다.':'이 학번 정정 요청을 반려할까요?')}</p>}
      <div className="button-row">
        {decision ? <>
          <button type="button" className="button compact primary" disabled={disabled||(decision==='approve'&&!canApprove)}
            onClick={()=>void review()}>{t(decision==='approve'?'학번 정정 승인 확정':'학번 정정 반려 확정')}</button>
          <button type="button" className="button compact" disabled={disabled} onClick={()=>{setDecision(null);setError('');}}>{t('취소')}</button>
        </> : <>
          <button type="button" className="button compact" disabled={disabled||!canApprove} onClick={()=>setDecision('approve')}>{t('승인')}</button>
          <button type="button" className="button compact" disabled={disabled} onClick={()=>setDecision('reject')}>{t('반려')}</button>
        </>}
      </div>
      {reviewing&&<p role="status">{t('학번 정정 요청을 처리하는 중입니다.')}</p>}
      {error&&<p className="form-error" role="alert">{t(error)}</p>}
    </>}
  </div>;
}

function StudentLink({ nickname, busy, onStudent }: { nickname: string; busy: boolean; onStudent: (nickname: string) => void }) {
  const { t } = useI18n();
  return <button className="text-link student-roster-link" type="button" disabled={busy} aria-haspopup="dialog"
    aria-label={t('{0}님의 수강생 정보 보기', { 0: nickname })} onClick={() => onStudent(nickname)}>{nickname}</button>;
}
