// src/session.js
export const sessions = new Map();

export function getSession(callSid) {
  let s = sessions.get(callSid);
  if (!s) {
    s = {
      sayQueue: [],
      greeted: false,
      convo: [],
      transcript: [],
      summaryTimer: null,
      summarySent: false,
      callerNumber: null,
      createdAt: Date.now(),
    };
    sessions.set(callSid, s);
  }
  return s;
}

export function enqueueSay(callSid, text) {
  getSession(callSid).sayQueue.push(text);
}
export function dequeueSay(callSid) {
  const s = getSession(callSid);
  return s.sayQueue.shift() || '';
}

export function hasGreeted(callSid) { return !!getSession(callSid).greeted; }
export function setGreeted(callSid) { getSession(callSid).greeted = true; }

export function convoRef(callSid) { return getSession(callSid).convo; }
export function transcriptRef(callSid) { return getSession(callSid).transcript; }

export function cancelSummary(callSid) {
  const s = getSession(callSid);
  if (s.summaryTimer) { clearTimeout(s.summaryTimer); s.summaryTimer = null; }
}
export function scheduleSummary(callSid, fn, ms = 20000) {
  const s = getSession(callSid);
  if (s.summaryTimer) clearTimeout(s.summaryTimer);
  s.summaryTimer = setTimeout(fn, ms);
}

export function markSummarySent(callSid) { getSession(callSid).summarySent = true; }
export function wasSummarySent(callSid) { return getSession(callSid).summarySent === true; }

// Optional TTL cleanup to avoid memory growth
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 2 * 60 * 60 * 1000); // 2h
setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions.entries()) {
    if (now - (s.createdAt || 0) > SESSION_TTL_MS) sessions.delete(sid);
  }
}, 30 * 60 * 1000).unref();
