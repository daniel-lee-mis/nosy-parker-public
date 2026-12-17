import {AppError} from './store.mjs';

// Look up only the selected post. A nickname may represent the project owner
// or be reused in another course, so the client never supplies an account ID.
export async function projectAuthor(store, user, {courseId, projectId, feedbackId}) {
  await store.admin(user, courseId);
  if (typeof projectId !== 'string' || !projectId) throw new AppError('프로젝트를 찾을 수 없어요.', 404);
  if (feedbackId === undefined) {
    const owner = await store.one(`SELECT a.email,a.student_number FROM projects p
      JOIN profiles a ON a.id=p.owner_id WHERE p.course_id=? AND p.id=?`, courseId, projectId);
    if (!owner) throw new AppError('프로젝트를 찾을 수 없어요.', 404);
    return {email:owner.email, studentNumber:owner.student_number};
  }
  if (typeof feedbackId !== 'string' || !feedbackId) throw new AppError('피드백을 찾을 수 없어요.', 404);
  const row = await store.one(`SELECT a.email,a.student_number,
      CASE WHEN f.hidden=1 THEN f.content END AS original
    FROM projects p JOIN feedbacks f ON f.project_id=p.id JOIN profiles a ON a.id=f.author_id
    WHERE p.course_id=? AND p.id=? AND f.id=? AND f.deleted=0`, courseId, projectId, feedbackId);
  if (!row) throw new AppError('피드백을 찾을 수 없어요.', 404);
  return {email:row.email, studentNumber:row.student_number, ...(row.original ? {original:row.original} : {})};
}
