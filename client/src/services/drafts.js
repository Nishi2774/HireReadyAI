// Local draft persistence so an in-progress answer/code survives a refresh,
// a failed submit, a network drop, or an expired session (re-login returns
// to the same page and the draft is restored). Drafts are per interview +
// question and per coding problem, and are cleared only on success/skip/reset.

export function interviewDraftKey(interviewId, questionId) {
  return `hireready_draft_interview_${interviewId}_${questionId || 'current'}`;
}

export function codingDraftKey(problemId) {
  return `hireready_draft_coding_${problemId}`;
}

export function loadDraft(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.text === 'string') return parsed.text;
    } catch { /* legacy/plain-text draft */ }
    return raw;
  } catch {
    return null;
  }
}

export function saveDraft(key, text) {
  try {
    if (!text) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, JSON.stringify({ text, savedAt: Date.now() }));
  } catch { /* storage unavailable/full: draft is best-effort */ }
}

export function clearDraft(key) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}
