import { REPORT_EMAIL } from './evolution.mjs';
import { STUDENT_NUMBER_CORRECTION_MAIL } from './student-number-corrections.mjs';
import { AppError } from './store.mjs';

const facultyNotices = new Set(['report', 'support', STUDENT_NUMBER_CORRECTION_MAIL]);
const studentMailTypes = "('feedback','admin-mail','project-registration-reminder')";
const studentMailPageSize = 20;

function parsePayload(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export async function listFacilitatorMail(store, user, { courseId, channel }) {
  await store.admin(user, courseId);
  if (channel !== 'student' && channel !== 'staff') {
    throw new AppError('메일 범주를 확인해 주세요.', 400);
  }
  const filter = channel === 'student' ? "n.type='feedback'" : "n.type<>'feedback'";
  const records = await store.all(`SELECT n.id,n.type,n.status,n.created_at,n.attempts,n.last_error,n.payload,
    p.email AS profile_email
    FROM notifications n LEFT JOIN profiles p ON p.id=n.recipient_id
    WHERE n.course_id=? AND ${filter}
    ORDER BY n.created_at DESC,n.id DESC LIMIT 100`, courseId);

  return { rows: records.map(({ payload: stored, profile_email, ...row }) => {
    const payload = parsePayload(stored);
    const fallback = facultyNotices.has(row.type) ? REPORT_EMAIL : profile_email;
    return {
      ...row,
      recipient_email: (typeof payload?.to === 'string' && payload.to) || fallback || null,
      payload: payload && [payload.from, payload.subject, payload.text].every(value => typeof value === 'string')
        ? { from: payload.from, subject: payload.subject, text: payload.text }
        : null,
    };
  }) };
}

function isMailId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 120;
}

async function checkStudentMailAccess(store, user, courseId, studentId) {
  if (!user) throw new AppError('먼저 로그인해 주세요.',401);
  if (!isMailId(courseId)) throw new AppError('강의를 선택해 주세요.',400);
  await store.admin(user, courseId);
  if (!isMailId(studentId) || !await store.one(`SELECT 1 FROM memberships m
    JOIN profiles p ON p.id=m.user_id AND p.role='student'
    WHERE m.course_id=? AND m.user_id=?`, courseId, studentId)) {
    throw new AppError('이 강의의 학생을 찾을 수 없어요.', 404);
  }
}

export async function listStudentMail(store, user, { courseId, studentId, cursor }) {
  await checkStudentMailAccess(store, user, courseId, studentId);
  if (cursor != null && (!Number.isSafeInteger(cursor.createdAt) || cursor.createdAt < 0 || !isMailId(cursor.id))) {
    throw new AppError('메일 기록을 찾을 수 없어요.', 400);
  }

  // A delivered digest has one provider ID shared by all its feedback records.
  const afterCursor = cursor == null ? '' : 'AND (created_at<? OR (created_at=? AND id<?))';
  const params = cursor == null ? [] : [cursor.createdAt, cursor.createdAt, cursor.id];
  const result = await store.all(`WITH recipient_mail AS (
    SELECT id,type,status,created_at,first_attempt_at,
      CASE WHEN type='feedback' AND status='provider_accepted' THEN COALESCE(NULLIF(provider_id,''),id)
        ELSE id END AS message_key
    FROM notifications WHERE course_id=? AND recipient_id=? AND type IN ${studentMailTypes}
  ), grouped_mail AS (
    SELECT id,type,status,created_at,
      MIN(first_attempt_at) OVER (PARTITION BY type,status,message_key) AS first_attempt_at,
      COUNT(*) OVER (PARTITION BY type,status,message_key) AS item_count,
      ROW_NUMBER() OVER (PARTITION BY type,status,message_key ORDER BY created_at DESC,id DESC) AS row_number
    FROM recipient_mail
  )
  SELECT id,type,status,created_at,first_attempt_at,item_count FROM grouped_mail
  WHERE row_number=1 ${afterCursor}
  ORDER BY created_at DESC,id DESC LIMIT ?`, courseId, studentId, ...params, studentMailPageSize+1);
  const rows = result.slice(0, studentMailPageSize).map(row => ({
    id: row.id,
    type: row.type,
    status: row.status,
    createdAt: Number(row.created_at),
    firstAttemptAt: row.first_attempt_at == null ? null : Number(row.first_attempt_at),
    itemCount: Number(row.item_count),
  }));
  const last = rows.at(-1);
  return { rows, nextCursor: result.length > studentMailPageSize ? { createdAt:last.createdAt, id:last.id } : null };
}

export async function studentMailBody(store, user, { courseId, studentId, notificationId }) {
  await checkStudentMailAccess(store, user, courseId, studentId);
  if (!isMailId(notificationId)) throw new AppError('메일 기록을 찾을 수 없어요.', 404);
  const row = await store.one(`SELECT type,status,provider_id,payload FROM notifications
    WHERE course_id=? AND recipient_id=? AND id=? AND type IN ${studentMailTypes}`,courseId,studentId,notificationId);
  if (!row) throw new AppError('메일 기록을 찾을 수 없어요.', 404);
  const copies = row.type==='feedback' && row.status==='provider_accepted' && row.provider_id
    ? await store.all(`SELECT payload FROM notifications WHERE course_id=? AND recipient_id=? AND provider_id=?
        AND type='feedback' AND status='provider_accepted' ORDER BY created_at,id LIMIT 40`,courseId,studentId,row.provider_id)
    : [row];
  const bodies = copies.map(copy=>parsePayload(copy.payload))
    .filter(payload=>typeof payload?.subject==='string' && typeof payload?.text==='string')
    .map(({subject,text})=>({subject,text}));
  return { bodies };
}
