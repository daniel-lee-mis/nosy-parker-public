import {randomUUID} from 'node:crypto';

export const STUDENT_NUMBER_CORRECTION_MIGRATION = '20261202-student-number-corrections';
export const STUDENT_NUMBER_CORRECTION_REASON_MIGRATION = '20261202-student-number-correction-reason';
export const STUDENT_NUMBER_CORRECTION_MAIL = 'student-number-correction';
export const CORRECTION_DDL = `CREATE TABLE IF NOT EXISTS student_number_corrections(
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(id),
  current_number TEXT NOT NULL,
  current_revision INTEGER NOT NULL,
  requested_number TEXT NOT NULL CHECK(requested_number<>current_number),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  requested_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by TEXT REFERENCES profiles(id)
)`;
export const CORRECTION_PENDING_INDEX = `CREATE UNIQUE INDEX IF NOT EXISTS student_number_corrections_pending
  ON student_number_corrections(course_id,user_id) WHERE status='pending'`;
export const CORRECTION_HISTORY_INDEX = `CREATE INDEX IF NOT EXISTS student_number_corrections_history
  ON student_number_corrections(course_id,user_id,requested_at DESC)`;
export const CORRECTION_APPROVAL_INDEX = `CREATE INDEX IF NOT EXISTS student_number_corrections_approved
  ON student_number_corrections(user_id) WHERE status='approved'`;

export function migrateStudentNumberCorrectionReason(db) {
  const marker = STUDENT_NUMBER_CORRECTION_REASON_MIGRATION;
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get(marker)) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(student_number_corrections)').all();
    if (!columns.some(column=>column.name==='reason')) db.exec('ALTER TABLE student_number_corrections ADD COLUMN reason TEXT');
    db.prepare('INSERT INTO schema_migrations VALUES(?,?) ON CONFLICT DO NOTHING').run(marker,Date.now());
    db.exec('COMMIT');
  } catch(error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const revisionCount = `SELECT COUNT(*) FROM student_number_corrections approved
  WHERE approved.user_id=p.id AND approved.status='approved'`;

export function validStudentNumber(value, check, text) {
  const number = text(value, '학번', 20);
  check(/^\d{6,20}$/.test(number), '학번은 숫자 6~20자리로 입력해 주세요. 앞자리 0도 보존합니다.');
  return number;
}

export function rethrowStudentNumberConflict(error, check) {
  const duplicate = (error.code === '23505' && error.constraint === 'profile_student_number') ||
    (error.errcode === 2067 && error.message.includes('profiles.student_number'));
  check(!duplicate, '이미 다른 계정에 등록된 학번입니다. 담당 교수에게 확인해 주세요.', 409);
  throw error;
}

const recorded = {message:'학번 정정 요청을 접수했어요. 퍼실리테이터 검토 후 반영됩니다.'};

export function createStudentNumberCorrections({one,all,run,transaction,member,admin,check,text,rate,mailFrom,reportEmail}) {
  function requestStudentNumberCorrection(user, body, origin) {
    check(user?.role==='student','학생 계정에서 학번 정정을 요청할 수 있어요.',403);
    const courseId = text(body.courseId, '강의', 100);
    const requested = validStudentNumber(body.requestedNumber, check, text);
    const reason = typeof body.reason==='string' ? body.reason.trim() : '';
    check(reason.length>0 && reason.length<=500, '정정 사유를 1~500자로 입력해 주세요.');
    return transaction(() => {
      member(user, courseId);
      const profile = one(`SELECT p.student_number, (${revisionCount}) AS revision FROM profiles p WHERE p.id=?`, user.id);
      check(profile?.student_number, '먼저 학번을 등록해 주세요.', 409);
      check(profile.student_number!==requested, '현재 등록된 학번과 다른 학번을 입력해 주세요.');

      const pending = one(`SELECT requested_number FROM student_number_corrections WHERE course_id=? AND user_id=? AND status='pending'`,
        courseId, user.id);
      if (pending) {
        check(pending.requested_number===requested, '이미 검토 중인 학번 정정 요청이 있어요.', 409);
        return recorded;
      }
      rate(`${user.id}:student-number-correction`, 5);
      const owner = one(`SELECT c.owner_id FROM courses c JOIN profiles p ON p.id=c.owner_id AND p.role='admin'
        JOIN memberships m ON m.course_id=c.id AND m.user_id=c.owner_id AND m.active=1 AND m.status='active'
        WHERE c.id=?`, courseId);
      check(owner, '담당 교수 정보를 확인할 수 없어요.', 409);
      const id = randomUUID();
      const now = Date.now();
      const created = run(`INSERT INTO student_number_corrections(id,course_id,user_id,current_number,current_revision,requested_number,requested_at,reason)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(course_id,user_id) WHERE status='pending' DO NOTHING`,
        id, courseId, user.id, profile.student_number, profile.revision, requested, now, reason);
      if (Number(created.changes) === 0) {
        const concurrent = one(`SELECT requested_number FROM student_number_corrections WHERE course_id=? AND user_id=? AND status='pending'`,
          courseId, user.id);
        check(concurrent?.requested_number===requested, '이미 검토 중인 학번 정정 요청이 있어요.', 409);
        return recorded;
      }

      const notificationId = randomUUID();
      const link = `${origin}/?view=admin&course=${encodeURIComponent(courseId)}#official-issues`;
      const payload = {from:mailFrom, to:reportEmail, subject:'[프로참견러] 학번 정정 요청 접수',
        text:`학번 정정 요청이 접수됐습니다. 담당 교수 계정으로 로그인해 확인해 주세요.\n\n${link}`};
      run(`INSERT INTO notifications(id,recipient_id,course_id,type,payload,created_at,updated_at,due_at,event_key)
        VALUES(?,?,?,?,?,?,?,?,?)`, notificationId, owner.owner_id, courseId, STUDENT_NUMBER_CORRECTION_MAIL,
        JSON.stringify(payload), now, now, now, `${STUDENT_NUMBER_CORRECTION_MAIL}/${id}`);
      return {...recorded, notificationId};
    });
  }

  function myStudentNumberCorrection(user, courseId) {
    check(user?.role==='student','학생 계정에서 정정 요청을 확인할 수 있어요.',403);
    member(user, courseId);
    const row = one(`SELECT status,requested_number,requested_at,reason FROM student_number_corrections
      WHERE course_id=? AND user_id=? ORDER BY requested_at DESC, current_revision DESC, (status='pending') DESC, id DESC LIMIT 1`,
      courseId, user.id);
    return {request:row ? {status:row.status, requestedNumber:row.requested_number, requestedAt:row.requested_at, reason:row.reason} : null};
  }

  function listStudentNumberCorrections(user, courseId, correctionId) {
    admin(user, courseId);
    const onlyOne = correctionId!==undefined;
    const rows = all(`SELECT x.id,x.current_number,x.requested_number,x.status,x.requested_at,x.reason,
      COALESCE(m.nickname,'수강생') AS nickname, r.name AS official_name, r.department AS official_department,
      CASE WHEN x.status='pending' AND p.role='student' AND p.student_number=x.current_number AND x.current_revision=(${revisionCount})
        AND m.active=1 AND m.status='active' AND r.student_number IS NOT NULL AND claimed.id IS NULL
        THEN 1 ELSE 0 END AS can_approve
      FROM student_number_corrections x JOIN profiles p ON p.id=x.user_id
      LEFT JOIN memberships m ON m.course_id=x.course_id AND m.user_id=x.user_id
      LEFT JOIN course_official_roster r ON r.course_id=x.course_id AND r.student_number=x.requested_number
      LEFT JOIN profiles claimed ON claimed.student_number=x.requested_number
      WHERE x.course_id=? ${onlyOne?'AND x.id=?':''} ORDER BY (x.status='pending') DESC, x.requested_at DESC, x.id DESC`,
      courseId,...(onlyOne?[correctionId]:[]));
    return rows.map(row=>({id:row.id, nickname:row.nickname, currentNumber:row.current_number,
      requestedNumber:row.requested_number, officialName:row.official_name, officialDepartment:row.official_department,
      status:row.status, requestedAt:row.requested_at, reason:row.reason, canApprove:Boolean(row.can_approve)}));
  }

  function reviewStudentNumberCorrection(user, body) {
    const courseId = text(body.courseId, '강의', 100);
    const id = text(body.correctionId, '정정 요청', 100);
    check(['approve','reject'].includes(body.decision), '승인 또는 반려를 선택해 주세요.');
    return transaction(() => {
      admin(user, courseId);
      const correction = one('SELECT * FROM student_number_corrections WHERE id=? AND course_id=?', id, courseId);
      check(correction, '이 강의의 학번 정정 요청을 찾을 수 없어요.', 404);
      const approved = body.decision==='approve';
      const status = approved?'approved':'rejected';
      const message = approved?'학번 정정을 승인했어요.':'학번 정정 요청을 반려했어요.';
      if (correction.status===status) return {message};
      check(correction.status==='pending', '이미 처리된 학번 정정 요청입니다.', 409);

      if (approved) {
        const current = one(`SELECT p.student_number, p.role, m.active, m.status, (${revisionCount}) AS revision
          FROM profiles p LEFT JOIN memberships m ON m.user_id=p.id AND m.course_id=? WHERE p.id=?`, courseId, correction.user_id);
        check(current?.role==='student' && current.active===1 && current.status==='active', '현재 참여 중인 학생만 승인할 수 있어요.', 409);
        check(current.student_number===correction.current_number && current.revision===correction.current_revision,
          '요청을 접수한 뒤 학번이 바뀌었어요. 이 요청은 반려해 주세요.', 409);
        check(one('SELECT 1 FROM course_official_roster WHERE course_id=? AND student_number=?', courseId, correction.requested_number),
          '요청 학번이 현재 강의의 공식 명단에 있어야 승인할 수 있어요.', 409);
        check(!one('SELECT 1 FROM profiles WHERE student_number=?', correction.requested_number),
          '이미 다른 계정에 등록된 학번입니다. 담당 교수에게 확인해 주세요.', 409);
        let updated;
        try {
          updated = run(`UPDATE profiles SET student_number=? WHERE id=? AND student_number=? AND role='student'
            AND EXISTS (SELECT 1 FROM memberships WHERE course_id=? AND user_id=profiles.id AND active=1 AND status='active')
            AND EXISTS (SELECT 1 FROM course_official_roster WHERE course_id=? AND student_number=?)
            AND ?=(SELECT COUNT(*) FROM student_number_corrections approved
              WHERE approved.user_id=profiles.id AND approved.status='approved')`,
            correction.requested_number, correction.user_id, correction.current_number, courseId, courseId, correction.requested_number,
            correction.current_revision);
        } catch(error) { rethrowStudentNumberConflict(error, check); }
        check(Number(updated.changes)===1, '학번이나 수강 정보가 변경됐어요. 새로 확인해 주세요.', 409);
      }

      const now = Date.now();
      const closed = run(`UPDATE student_number_corrections SET status=?,reviewed_at=?,reviewed_by=?
        WHERE id=? AND course_id=? AND status='pending'`, status, now, user.id, id, courseId);
      check(Number(closed.changes)===1,'이미 처리된 학번 정정 요청입니다.',409);
      run(`UPDATE notifications SET status='cancelled',payload=NULL,updated_at=?
        WHERE type=? AND event_key=? AND status IN ('pending','failed','unknown')`,
        now, STUDENT_NUMBER_CORRECTION_MAIL, `${STUDENT_NUMBER_CORRECTION_MAIL}/${id}`);
      return {message};
    });
  }

  return {requestStudentNumberCorrection,myStudentNumberCorrection,listStudentNumberCorrections,reviewStudentNumberCorrection};
}
