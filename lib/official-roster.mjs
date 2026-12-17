import {COURSE_STUDENTS_CTE,STUDENT_ACTIVITY_CTES,VISIBLE_FEEDBACK_CTE,groupStudentActivity} from './student-activity.mjs';
import {summarizeRosterActivity} from './participation.mjs';

export const OFFICIAL_ROSTER_MIGRATION = '20261202-official-roster';
export const OFFICIAL_ROSTER_DDL = `
  CREATE TABLE IF NOT EXISTS course_official_roster(
    course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    student_number TEXT NOT NULL,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    PRIMARY KEY(course_id,student_number)
  );`;

const ROSTER_COMPARISON_CTES = `official_list AS (
    SELECT course_id, student_number, name, department FROM course_official_roster WHERE course_id=?
  ), roster_comparison AS (
    SELECT 'listed' AS source, r.student_number, r.name, r.department, s.nickname, s.id AS account_id,
      CASE WHEN s.id IS NULL THEN 'no-account'
        WHEN s.active=1 AND s.status='active' THEN 'matched' ELSE 'inactive' END AS status
    FROM official_list r LEFT JOIN course_students s ON s.student_number=r.student_number
    UNION ALL
    SELECT 'unmatched', s.student_number, NULL, NULL, s.nickname, s.id, s.status
    FROM course_students s WHERE NOT EXISTS (
      SELECT 1 FROM official_list r WHERE r.student_number=s.student_number
    )
  )`;

const reminderEligibility = `FROM course_official_roster r
  JOIN profiles p ON p.student_number=r.student_number AND p.role='student'
  JOIN memberships m ON m.course_id=r.course_id AND m.user_id=p.id
  WHERE m.active=1 AND m.status='active' AND p.email<>''
    AND NOT EXISTS (SELECT 1 FROM projects project WHERE project.course_id=r.course_id AND project.owner_id=p.id)`;

export function validateOfficialRosterRows(rows, check, text) {
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 500,
    '공식 명단은 1~500명으로 입력해 주세요.');
  const rowsByNumber = new Map();
  return rows.map((row, index) => {
    const line = `${index + 1}행`;
    check(row && typeof row === 'object' && !Array.isArray(row), `${line}의 정보를 확인해 주세요.`);
    const studentNumber = typeof row.studentNumber === 'string' ? row.studentNumber.trim() : '';
    check(/^\d{6,20}$/.test(studentNumber), `${line}의 학번은 숫자 6~20자리로 입력해 주세요.`);
    check(!rowsByNumber.has(studentNumber), `${line}의 학번이 ${rowsByNumber.get(studentNumber)}행과 중복되어 있어요.`);
    rowsByNumber.set(studentNumber, index + 1);
    return {
      studentNumber,
      name: text(row.name, `${line} 이름`, 100),
      department: text(row.department, `${line} 학과`, 120),
    };
  });
}

export function insertOfficialRosterRows(run, courseId, rows) {
  const values = '(?,?,?,?)' + ',(?,?,?,?)'.repeat(rows.length - 1);
  return run(`INSERT INTO course_official_roster(course_id,student_number,name,department) VALUES ${values}`,
    ...rows.flatMap(row => [courseId, row.studentNumber, row.name, row.department]));
}

function comparisonReport(comparison) {
  const rows = [];
  const unmatchedAccounts = [];
  for (const entry of comparison) {
    if (entry.source === 'listed') {
      rows.push({studentNumber:entry.student_number, name:entry.name, department:entry.department,
        nickname:entry.nickname, status:entry.status, projectCount:entry.project_count});
    } else if (entry.source === 'unmatched') {
      unmatchedAccounts.push({studentNumber:entry.student_number, nickname:entry.nickname, status:entry.status});
    }
  }
  return { rows, unmatchedAccounts };
}

export function createOfficialRoster({ one, all, run, transaction, admin, member, requireRegistration, check, text }) {
  function compareOfficialRoster(courseId, issuesOnly = false) {
    const comparison = all(`WITH ${COURSE_STUDENTS_CTE}, ${ROSTER_COMPARISON_CTES}
      SELECT c.*, CASE WHEN c.source='listed' AND c.account_id IS NOT NULL THEN (
        SELECT COUNT(*) FROM projects p WHERE p.course_id=? AND p.owner_id=c.account_id
      ) END AS project_count
      FROM roster_comparison c
      ${issuesOnly ? "WHERE c.status<>'matched' AND EXISTS (SELECT 1 FROM official_list)" : ''}
      ORDER BY source, student_number, nickname`, courseId, courseId, courseId);
    return comparisonReport(comparison);
  }

  function officialRoster(user, courseId) {
    admin(user, courseId);
    return compareOfficialRoster(courseId);
  }

  function replaceOfficialRoster(user, courseId, rows) {
    admin(user, courseId);
    const validated = validateOfficialRosterRows(rows, check, text);
    return transaction(() => {
      run('DELETE FROM course_official_roster WHERE course_id=?', courseId);
      insertOfficialRosterRows(run, courseId, validated);
      return compareOfficialRoster(courseId);
    });
  }

  function officialActivity(user, courseId) {
    admin(user, courseId);
    const rows = all(`WITH ${COURSE_STUDENTS_CTE}, ${ROSTER_COMPARISON_CTES}, ${STUDENT_ACTIVITY_CTES},
      issue_counts AS (
        SELECT COUNT(CASE WHEN source='listed' THEN 1 END) AS roster_count,
          COUNT(CASE WHEN source='listed' AND status='no-account' THEN 1 END) AS no_account,
          COUNT(CASE WHEN source='listed' AND status='inactive' THEN 1 END) AS inactive,
          COUNT(CASE WHEN source='unmatched' THEN 1 END) AS unmatched
        FROM roster_comparison
      )
      SELECT i.*, (SELECT COUNT(*) FROM student_number_corrections WHERE course_id=? AND status='pending') AS corrections,
        a.nickname, a.status, a.feedback_count, a.helpful_received, a.project_id,
        a.title, a.current_version, a.archived, a.hidden
      FROM issue_counts i LEFT JOIN student_activity a ON (
        i.roster_count=0 OR EXISTS (
          SELECT 1 FROM roster_comparison c WHERE c.source='listed' AND c.account_id=a.id
        )
      )
      ORDER BY a.nickname, a.updated_at DESC, a.project_id`, courseId, courseId, courseId, courseId);
    const { roster_count, no_account, inactive, unmatched, corrections } = rows[0];
    const rosterCount = Number(roster_count);
    const hasRoster = rosterCount > 0;
    return {
      hasRoster,
      rosterCount,
      rows: [...groupStudentActivity(rows).values()],
      issues: {noAccount:Number(no_account), inactive:Number(inactive), unmatched:hasRoster ? Number(unmatched) : 0, corrections:Number(corrections)},
    };
  }

  function courseActivitySummary(user, courseId) {
    check(user, '먼저 로그인해 주세요.', 401);
    member(user, courseId);
    requireRegistration(user);
    const rows = all(`WITH ${COURSE_STUDENTS_CTE}, ${VISIBLE_FEEDBACK_CTE}, roster_accounts AS (
        SELECT r.course_id, s.id AS account_id
        FROM course_official_roster r LEFT JOIN course_students s ON s.student_number=r.student_number
        WHERE r.course_id=?
      ), project_counts AS (
        SELECT p.owner_id, COUNT(*) AS n
        FROM roster_accounts r JOIN projects p ON p.course_id=r.course_id AND p.owner_id=r.account_id
        GROUP BY p.owner_id
      ), feedback_counts AS (
        SELECT f.author_id, COUNT(*) AS n
        FROM roster_accounts r JOIN visible_feedback f ON f.author_id=r.account_id
        GROUP BY f.author_id
      )
      SELECT CASE WHEN r.account_id IS NULL THEN 0 ELSE 1 END AS linked,
        COALESCE(p.n,0) AS project_count, COALESCE(f.n,0) AS feedback_count
      FROM roster_accounts r LEFT JOIN project_counts p ON p.owner_id=r.account_id
      LEFT JOIN feedback_counts f ON f.author_id=r.account_id`, courseId, courseId, courseId);
    const rosterCount = rows.length;
    if (!rosterCount) return null;
    const linkedCount = rows.reduce((sum,row)=>sum+Number(row.linked),0);
    const stats = summarizeRosterActivity(rows.map(row=>({
      projectCount:Number(row.project_count), feedbackCount:Number(row.feedback_count),
    })),rosterCount);
    return {rosterCount, linkedCount, stats};
  }

  function officialIssues(user, courseId) {
    admin(user, courseId);
    return compareOfficialRoster(courseId, true);
  }

  function studentIdentity(user, courseId, nickname) {
    admin(user, courseId);
    const name = text(nickname, '닉네임', 120);
    const rows = all(`WITH ${COURSE_STUDENTS_CTE}, ${STUDENT_ACTIVITY_CTES},
      selected_student AS (SELECT * FROM course_students WHERE nickname=?),
      project_items AS (
        SELECT 0 AS feedback_target, a.project_id, a.title, a.current_version, a.archived,
          a.hidden, a.updated_at, a.feedback_count, a.helpful_received
        FROM student_activity a JOIN selected_student s ON s.id=a.id
        UNION ALL
        SELECT 1, p.id, v.title, p.current_version, p.archived, p.hidden, p.updated_at, COUNT(*), NULL
        FROM selected_student s JOIN visible_feedback f ON f.author_id=s.id
        JOIN projects p ON p.id=f.project_id
        JOIN versions v ON v.project_id=p.id AND v.version=p.current_version
        GROUP BY p.id, v.title, p.current_version, p.archived, p.hidden, p.updated_at
      )
      SELECT s.id, s.student_number, s.nickname, s.status, p.email, r.name, r.department, i.*,
        EXISTS (SELECT 1 ${reminderEligibility} AND r.course_id=s.course_id AND p.id=s.id) AS can_send_project_reminder
      FROM selected_student s JOIN profiles p ON p.id=s.id
      LEFT JOIN course_official_roster r ON r.course_id=s.course_id AND r.student_number=s.student_number
      CROSS JOIN project_items i
      ORDER BY i.feedback_target, i.updated_at DESC, i.project_id`, courseId, courseId, name);
    const owned = rows.filter(entry=>entry.feedback_target===0);
    const row = owned[0];
    check(row, '이 강의의 학생을 찾을 수 없어요.', 404);
    const {projects, feedbackCount, helpfulReceived} = groupStudentActivity(owned).get(row.nickname);
    const feedbackProjects = rows.filter(entry=>entry.feedback_target===1).map(entry=>({
      id:entry.project_id, title:entry.title, feedbackCount:Number(entry.feedback_count),
    }));
    return { studentNumber:row.student_number, name:row.name, department:row.department,
      email:row.email, studentId:row.id, status:row.status, canSendProjectReminder:Boolean(row.can_send_project_reminder),
      activity:{projects, feedbackCount, helpfulReceived, feedbackProjects} };
  }

  function officialActivityExport(user, courseId) {
    admin(user, courseId);
    const result = all(`WITH ${COURSE_STUDENTS_CTE}, ${ROSTER_COMPARISON_CTES}, ${STUDENT_ACTIVITY_CTES}
      SELECT course.name AS course_name, course.term AS course_term, c.*,
        a.status AS activity_status, a.feedback_count, a.helpful_received, a.project_id,
        a.title, a.current_version, a.archived, a.hidden
      FROM courses course LEFT JOIN roster_comparison c ON TRUE
      LEFT JOIN student_activity a ON a.id=c.account_id
      WHERE course.id=?
      ORDER BY c.source, c.student_number, c.nickname, a.updated_at DESC, a.project_id`,
      courseId, courseId, courseId, courseId);
    check(result[0], '강의를 찾을 수 없어요.', 404);
    const course = {name:result[0].course_name, term:result[0].course_term};
    const activities = groupStudentActivity(result.map(row => ({...row, status:row.activity_status})));
    const comparison = new Map();
    for (const row of result) {
      const key = row.source === 'listed' ? `listed:${row.student_number}` : `unmatched:${row.account_id}`;
      const activity = activities.get(row.nickname);
      comparison.set(key, {...row, project_count:activity?.projects.length ?? null});
    }
    const { rows, unmatchedAccounts } = comparisonReport(comparison.values());
    const withActivity = row => ({...row, activity:activities.get(row.nickname) ?? null});
    return {course, rows:rows.map(withActivity), unmatchedAccounts:unmatchedAccounts.map(withActivity)};
  }

  function reminderPreview(user, courseId) {
    admin(user, courseId);
    const eligible = all(`SELECT r.student_number, r.name, r.department, m.nickname, p.email
      ${reminderEligibility} AND r.course_id=?
      ORDER BY r.student_number`, courseId);
    return { recipients: eligible.map(({student_number, name, department, nickname, email}) =>
      ({studentNumber:student_number, name, department, nickname, email})), checkedAt: Date.now() };
  }

  function projectReminderRecipient(courseId, studentId) {
    return one(`SELECT p.email,p.language ${reminderEligibility} AND r.course_id=? AND p.id=?`,courseId,studentId);
  }

  return { officialRoster, replaceOfficialRoster, reminderPreview, projectReminderRecipient, officialActivity, courseActivitySummary, officialIssues, studentIdentity, officialActivityExport };
}
