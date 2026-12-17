'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { MailStatusBadge, MailTypeBadge } from './facilitator-mail';
import { useI18n } from './i18n';
import type { RosterAction } from './official-roster';

type Scope = { courseId: string; studentId: string; act: RosterAction };
type Cursor = { createdAt: number; id: string };
type StudentMailRow = {
  id: string; type: string; status: string; createdAt: number; firstAttemptAt: number | null; itemCount: number;
};
type StudentMailPage = { rows: StudentMailRow[]; nextCursor: Cursor | null };
type MailCopy = { subject: string; text: string };

export function StudentMailHistory(props: Scope) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <details className="student-mail-history" onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>{t('발송된 메일')}</summary>
    {open && <StudentMailList {...props}/>}
  </details>;
}

function StudentMailList({ courseId, studentId, act }: Scope) {
  const { t, date } = useI18n();
  const sequence = useRef(0);
  const [rows, setRows] = useState<StudentMailRow[]>([]);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');

  async function load(after: Cursor | null) {
    const request = ++sequence.current;
    setPending(true);
    setError('');
    const result: StudentMailPage | null = await act('student-mail-history', { courseId, studentId, cursor: after }, false,
      message => { if (sequence.current === request) setError(message); });
    if (sequence.current !== request) return;
    if (result) {
      setRows(previous => after ? [...previous, ...result.rows] : result.rows);
      setCursor(result.nextCursor);
    }
    setPending(false);
  }

  const loadFirstPage = useEffectEvent(() => { void load(null); });
  useEffect(() => {
    loadFirstPage();
    return () => { sequence.current++; };
  }, [courseId, studentId]);

  return <div className="student-mail-records">
    {pending && <p className="muted" role="status">{t('메일 기록을 불러오는 중입니다.')}</p>}
    {error && <div>
      <p className="form-error" role="alert">{t(error)}</p>
      <button type="button" className="button compact" onClick={() => void load(cursor)}>{t('다시 시도')}</button>
    </div>}
    {!pending && !error && rows.length === 0 && <p className="muted">{t('이 학생의 메일 기록이 없어요.')}</p>}
    {rows.length > 0 && <p className="muted small">{t('메일 서버 수락은 수신함 도착 여부와 별개입니다.')}</p>}
    {rows.map(row => <article className="mail-item" key={row.id}>
      <div className="flex-row">
        <MailTypeBadge type={row.type}/>
        <MailStatusBadge status={row.status}/>
        {row.itemCount > 1 && <span className="badge">{t('피드백 {0}건 묶음',{0:row.itemCount})}</span>}
      </div>
      <p className="muted small">
        {t('접수 {0}',{0:date(row.createdAt)})}
        {row.firstAttemptAt != null && <> · {t('최초 발송 시도 {0}',{0:date(row.firstAttemptAt)})}</>}
      </p>
      <StudentMailCopy {...{courseId,studentId,act}} row={row}/>
    </article>)}
    {cursor && !error && <button type="button" className="button compact" disabled={pending}
      onClick={() => void load(cursor)}>{t('메일 기록 더 보기')}</button>}
  </div>;
}

function StudentMailCopy({ row, ...scope }: Scope & { row: StudentMailRow }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <details onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>{t('보관된 본문 보기')}</summary>
    {open && <StudentMailCopyContent {...scope} row={row}/>}
  </details>;
}

function StudentMailCopyContent({ courseId, studentId, act, row }: Scope & { row: StudentMailRow }) {
  const { t } = useI18n();
  const [bodies, setBodies] = useState<MailCopy[] | null>(null);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  async function load() {
    const request = ++sequence.current;
    setError('');
    const result: { bodies: MailCopy[] } | null = await act('student-mail-body',
      { courseId, studentId, notificationId: row.id }, false,
      message => { if (sequence.current === request) setError(message); });
    if (result && sequence.current === request) setBodies(result.bodies);
  }
  const loadBody = useEffectEvent(() => { void load(); });
  useEffect(() => {
    loadBody();
    return () => { sequence.current++; };
  }, [courseId, studentId, row.id]);

  if (error) return <div>
    <p className="form-error" role="alert">{t(error)}</p>
    <button type="button" className="button compact" onClick={() => void load()}>{t('다시 시도')}</button>
  </div>;
  if (!bodies) return <p className="muted" role="status">{t('메일 기록을 불러오는 중입니다.')}</p>;
  if (!bodies.length) return <p className="muted">{t('본문 사본이 정리되었거나 발송이 취소됐어요.')}</p>;

  return <>
    {row.type === 'feedback' && <p className="muted small">{t('게시 당시 보관한 개별 알림 사본입니다. 실제 발송된 본문과 다를 수 있어요.')}</p>}
    {bodies.map((body,index) => <div className="mail-preview" key={index}>
      <p><strong>{t('제목:')}</strong> {body.subject}</p>
      <pre>{body.text}</pre>
    </div>)}
  </>;
}
