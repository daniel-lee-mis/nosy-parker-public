// Keep a single copy of the draft. The key already identifies the account,
// class, project, version and (for replies) the parent feedback.
export function openDraft(storage, key) {
  const { requestId, ...saved } = storage.get(key) ?? {};
  let pending = typeof requestId === 'string' ? requestId : '';
  let fields = saved;

  function save(next) {
    if (JSON.stringify(fields) === JSON.stringify(next)) return;
    fields = next;
    pending = '';
    storage.set(key, next);
  }

  function begin(next) {
    save(next);
    pending ||= crypto.randomUUID();
    // If the server saves but the response is lost, a reload can retry the same request.
    storage.set(key, { ...next, requestId: pending });
    return pending;
  }

  function complete(id, reset = {}) {
    if (pending !== id) return;
    if (storage.get(key)?.requestId === id) storage.remove(key);
    // The form reset must not overwrite a newer draft saved by another tab.
    fields = reset;
    pending = '';
  }

  return { key, get fields() { return fields; }, save, begin, complete };
}

export const isLinkableFeedback = feedback =>
  feedback.kind === 'feedback' && !feedback.deleted && !feedback.hidden;

export function restoreProjectDraft(defaults, saved, linkable) {
  const fields = { ...defaults };
  for (const name of Object.keys(defaults)) {
    if (typeof saved[name] === typeof defaults[name]) fields[name] = saved[name];
  }
  const available = new Set(linkable.map(feedback => feedback.id));
  const selected = Array.isArray(saved.feedbackIds) ? saved.feedbackIds : [];
  fields.feedbackIds = selected.filter(id => available.has(id));
  return { fields, removed: selected.length - fields.feedbackIds.length };
}
