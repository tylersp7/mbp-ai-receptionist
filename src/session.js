export const sessions = new Map();

export function getSession(callSid) {
  let s = sessions.get(callSid);
  if (!s) {
    s = { sayQueue: [], greeted: false, convo: [], transcript: [], summaryTimer: null, summarySent: false };
    sessions.set(callSid, s);
  }
  return s;
}

export function enqueueSay(callSid, text) {
  const s = getSession(callSid);
  s.sayQueue.push(text);
}

export function dequeueSay(callSid) {
  const s = getSession(callSid);
  if (!s) return '';
  return s.sayQueue.shift() || '';
}

export function hasGreeted(callSid) {
  return getSession(callSid).greeted === true;
}
export function setGreeted(callSid) {
  getSession(callSid).greeted = true;
}

export function convoRef(callSid) {
  return getSession(callSid).convo;
}

export function cancelSummary(callSid) {
  const s = getSession(callSid);
  if (s?.summaryTimer) { clearTimeout(s.summaryTimer); s.summaryTimer = null; }
}

export function scheduleSummary(callSid, fn, ms = 5000) {
  const s = getSession(callSid);
  if (s.summaryTimer) clearTimeout(s.summaryTimer);
  s.summaryTimer = setTimeout(fn, ms);
}

export function transcriptRef(callSid) {
  return getSession(callSid).transcript;
}

export function markSummarySent(callSid) {
  getSession(callSid).summarySent = true;
}

export function wasSummarySent(callSid) {
  return getSession(callSid).summarySent === true;
}
