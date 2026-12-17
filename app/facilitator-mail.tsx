'use client';

import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Mail, Trash2 } from 'lucide-react';
import type { Snapshot } from '../lib/types';
import type { RosterAction } from './official-roster';
import { useI18n } from './i18n';

type Channel = 'student' | 'staff';
type MailRow = {
  id: string;
  type: string;
  status: string;
  created_at: number;
  recipient_email: string | null;
  attempts: number;
  last_error: string | null;
  payload: { from: string; subject: string; text: string } | null;
};
type MailQuota = NonNullable<Snapshot['admin']>['mailQuota'];

const channelLabels: Record<Channel, string> = {
  student: '학생 간 피드백 알림',
  staff: '교수·시스템 메일',
};
const mailLabels: Record<string, string> = {
  feedback: '새 피드백 알림',
  report: '신고 검토 알림',
  support: '제안/버그 접수',
  'student-number-correction': '학번 정정 요청 알림',
  'admin-mail': '직접 보낸 교수 메일',
  'project-registration-reminder': '프로젝트 등록 요청',
};
const statusNames: Record<string, string> = {
  preview: '미리보기 준비', pending: '발송 대기', processing: '처리 중',
  provider_accepted: '메일 서버 수락', failed: '실패', unknown: '확인 필요', cancelled: '취소',
};
const statusColors: Record<string, string> = { preview: 'green', unknown: 'orange', failed: 'orange' };

export function MailTypeBadge({ type }: {type: string}) {
  const { t } = useI18n();
  return <span className={`badge ${type === 'report' ? 'orange' : 'blue'}`}>{t(mailLabels[type] ?? '기타 시스템 메일')}</span>;
}

export function MailStatusBadge({ status }: {status: string}) {
  const { t } = useI18n();
  return <span className={`badge ${statusColors[status] ?? ''}`}>{t(statusNames[status] ?? status)}</span>;
}

export function FacilitatorMail({ courseId, busy, act, mailQuota, transport }: {
  courseId: string;
  busy: boolean;
  act: RosterAction;
  mailQuota?: MailQuota;
  transport: string;
}) {
  const { t, date } = useI18n();
  const sequence = useRef(0);
  const openRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<Channel>('staff');
  const [rows, setRows] = useState<MailRow[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { sequence.current++; }, []);

  async function load(next: Channel) {
    const request = ++sequence.current;
    setChannel(next);
    setRows(null);
    setPending(true);
    setError('');
    try {
      const result: { rows: MailRow[] } | null = await act('facilitator-mail', { courseId, channel: next }, false, message => {
        if (request === sequence.current) setError(message);
      });
      if (request === sequence.current && result) setRows(result.rows);
    } finally {
      if (request === sequence.current) setPending(false);
    }
  }

  function toggle(event: SyntheticEvent<HTMLDetailsElement>) {
    if (event.target !== event.currentTarget || event.currentTarget.open === openRef.current) return;
    const next = event.currentTarget.open;
    openRef.current = next;
    setOpen(next);
    if (next) { void load(channel); return; }
    sequence.current++;
    setRows(null);
    setPending(false);
    setError('');
  }

  async function update(action: 'cleanup-mail' | 'retry-mail', notificationId?: string) {
    const request = ++sequence.current;
    setPending(true);
    setError('');
    try {
      const result = await act(action, { courseId, notificationId }, true, message => {
        if (request === sequence.current) setError(message);
      });
      if (request === sequence.current && result) await load(channel);
    } finally {
      if (request === sequence.current) setPending(false);
    }
  }

  const disabled = busy || pending;
  return <details className="admin-section private-mail" onToggle={toggle}>
    <summary>{t('메일 알림 기록 펼치기 · 교수 전용')}</summary>
    {open && <>
      <div className="section-heading">
        <h2><Mail size={20} aria-hidden="true"/>{t('메일 알림 작업대')}</h2>
        <button className="button compact" type="button" disabled={disabled} onClick={() => void update('cleanup-mail')}>
          <Trash2 size={14} aria-hidden="true"/>{t('오래된 본문 정리')}
        </button>
      </div>
      <p className="muted">{t(transport === 'smtp'
        ? '메일 서버 연결이 켜져 있습니다.'
        : '실제 메일 발송 연결을 준비 중이며, 현재는 미리보기로 보관합니다.')}</p>
      {mailQuota && <p className="inline-note">
        {t('최근 24시간 앱 발송 시도')} {mailQuota.used} / {mailQuota.limit}{t('통 · 남은 예산')} {mailQuota.remaining}{t('통')}
        {mailQuota.nextAt > Date.now() && t(' · {0} 이후 자동 재개', { 0: date(mailQuota.nextAt) })}
        {t('. 수신자별로 개별 발송하며, 한도에 도달하면 댓글을 보존하고 메일을 대기시킵니다. Gmail에서 직접 보낸 메일은 이 숫자에 포함되지 않습니다.')}
      </p>}
      <div className="flex-row" role="group" aria-label={t('메일 알림 작업대')}>
        {(['student', 'staff'] as const).map(item => <button key={item} type="button"
          className={`button compact${item === channel ? ' primary' : ''}`}
          disabled={disabled} aria-pressed={item === channel}
          onClick={() => { if (item !== channel) void load(item); }}>{t(channelLabels[item])}</button>)}
      </div>
      {pending && <p className="muted" role="status">{t('메일 기록을 불러오는 중입니다.')}</p>}
      {error && <div>
        <p className="form-error" role="alert">{t(error)}</p>
        <button className="button compact" type="button" disabled={disabled} onClick={() => void load(channel)}>{t('다시 시도')}</button>
      </div>}
      {rows?.length === 0 && <p className="muted">{t('선택한 범주에 메일 기록이 없어요.')}</p>}
      {rows?.map(row => <article className="mail-item" key={row.id}>
        <div className="flex-row">
          <MailTypeBadge type={row.type}/>
          <MailStatusBadge status={row.status}/>
          <time>{date(row.created_at)}</time>
        </div>
        <p className="small muted">{t('받는 사람:')} {row.recipient_email ?? '—'} {t('· 시도')} {row.attempts}{t('회')}</p>
        {row.last_error && <p className="form-error">{t(row.last_error)}</p>}
        <details>
          <summary>{t('메일 본문 미리보기')}</summary>
          {row.payload ? <div className="mail-preview">
            <p><strong>{t('보낸 사람:')}</strong> {row.payload.from}</p>
            <p><strong>{t('제목:')}</strong> {row.payload.subject}</p>
            <pre>{row.payload.text}</pre>
          </div> : <p className="muted">{t('본문 사본이 정리되었거나 발송이 취소됐어요.')}</p>}
        </details>
        {((row.type !== 'feedback' && row.status === 'pending') || ['processing', 'failed'].includes(row.status)) && <button className="button compact" type="button"
          disabled={disabled} onClick={() => void update('retry-mail', row.id)}>{t('상태 확인 · 재시도')}</button>}
        {row.status === 'unknown' && <p className="small muted">
          {t('중복 방지를 위해 자동 재시도하지 않습니다. 제공자 기록을 먼저 확인해 주세요.')}
        </p>}
      </article>)}
    </>}
  </details>;
}
