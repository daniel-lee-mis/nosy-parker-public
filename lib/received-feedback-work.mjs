function feedbackLocation(entry) {
  return entry ? {id:entry.id, projectId:entry.project_id, version:entry.version} : null;
}

export function summarizeReceivedFeedback(project, received) {
  const visible = project.hidden ? [] : received.filter(entry=>entry.project_id===project.id);
  const actionable = project.archived ? [] : visible.sort((a,b)=>b.created_at-a.created_at || a.id.localeCompare(b.id));
  const unanswered = actionable.filter(entry=>!entry.owner_replied);
  const pendingReview = actionable.filter(entry=>entry.review==='pending' && !entry.version_linked);
  return {
    receivedFeedbackCount:visible.length,
    unansweredFeedbackCount:unanswered.length,
    pendingReviewCount:pendingReview.length,
    nextUnansweredFeedback:feedbackLocation(unanswered[0]),
    nextPendingReviewFeedback:feedbackLocation(pendingReview[0]),
  };
}
