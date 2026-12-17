export const COURSE_STUDENTS_CTE = `course_students AS (
  SELECT p.id, p.student_number, m.course_id, m.nickname, m.active,
    CASE WHEN m.active=0 AND m.status='active' THEN 'left' ELSE m.status END AS status
  FROM memberships m JOIN profiles p ON p.id=m.user_id
  WHERE m.course_id=? AND p.role='student'
)`;

export const VISIBLE_FEEDBACK_CTE = `visible_feedback AS (
  SELECT f.id, f.author_id, p.course_id, f.project_id
  FROM projects p JOIN feedbacks f ON f.project_id=p.id
  WHERE p.course_id=? AND p.hidden=0 AND p.archived=0 AND f.kind='feedback' AND f.deleted=0 AND f.hidden=0
)`;

// Keep course_students complete for the facilitator's mismatch report. A roster
// with zero matches is still a roster, so it must produce an empty ranking.
export const RANKING_CTES = `${VISIBLE_FEEDBACK_CTE}, ranked_students AS (
  SELECT s.id,s.nickname FROM course_students s
  WHERE s.active=1 AND s.status='active' AND (
    NOT EXISTS (SELECT 1 FROM course_official_roster r WHERE r.course_id=s.course_id)
    OR EXISTS (SELECT 1 FROM course_official_roster r
      WHERE r.course_id=s.course_id AND r.student_number=s.student_number)
  )
), helpful_votes AS (
  SELECT f.id AS feedback_id,f.author_id,r.user_id,r.created_at,
    CASE WHEN writer.id IS NOT NULL THEN voter.id END AS counted_by
  FROM visible_feedback f JOIN feedback_helpful r ON r.feedback_id=f.id
  LEFT JOIN ranked_students writer ON writer.id=f.author_id
  LEFT JOIN ranked_students voter ON voter.id=r.user_id
)`;

export const STUDENT_FEEDBACK_COUNTS_CTES = `${RANKING_CTES}, feedback_counts AS (
  SELECT author_id, COUNT(*) AS n FROM visible_feedback GROUP BY author_id
), helpful_counts AS (
  SELECT author_id, COUNT(counted_by) AS n FROM helpful_votes GROUP BY author_id
)`;

export const STUDENT_ACTIVITY_CTES = `${STUDENT_FEEDBACK_COUNTS_CTES}, student_activity AS (
  SELECT s.id, s.nickname, s.status, COALESCE(feedback_counts.n,0) AS feedback_count,
    COALESCE(helpful_counts.n,0) AS helpful_received, p.id AS project_id, v.title,
    p.current_version, p.archived, p.hidden, p.updated_at
  FROM course_students s
  LEFT JOIN feedback_counts ON feedback_counts.author_id=s.id
  LEFT JOIN helpful_counts ON helpful_counts.author_id=s.id
  LEFT JOIN projects p ON p.owner_id=s.id AND p.course_id=s.course_id
  LEFT JOIN versions v ON v.project_id=p.id AND v.version=p.current_version
)`;

export function groupStudentActivity(rows) {
  const byNickname = new Map();
  for (const row of rows) {
    if (row.nickname === null) continue;
    if (!byNickname.has(row.nickname)) {
      byNickname.set(row.nickname, {nickname:row.nickname, status:row.status, feedbackCount:Number(row.feedback_count),
        helpfulReceived:Number(row.helpful_received), projects:[]});
    }
    if (row.project_id) byNickname.get(row.nickname).projects.push({id:row.project_id, title:row.title,
      version:row.current_version, archived:Boolean(row.archived), hidden:Boolean(row.hidden)});
  }
  return byNickname;
}
