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
      lead: { name: null, email: null, company: null, phone: null, intent: null },
      bookingDelivered: false,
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

// Lead data management
export function getLeadData(callSid) { return getSession(callSid).lead; }
export function updateLeadData(callSid, fields) {
  const session = getSession(callSid);
  Object.keys(fields).forEach(key => {
    const value = fields[key];
    if (value !== null && value !== undefined && String(value).trim() !== '' && String(value).trim() !== '###-###-####') {
      session.lead[key] = String(value).trim();
    }
  });
  return session.lead;
}

// Caller number management
export function getCallerNumber(callSid) { return getSession(callSid).callerNumber; }
export function setCallerNumber(callSid, number) { 
  const session = getSession(callSid);
  if (!session.callerNumber && number) {
    session.callerNumber = number;
    console.log('[Session] Stored caller number:', number);
  }
  return session.callerNumber;
}

// Booking delivery management
export function isBookingDelivered(callSid) { return getSession(callSid).bookingDelivered; }
export function markBookingDelivered(callSid) { 
  getSession(callSid).bookingDelivered = true;
  console.log('[Session] Marked booking delivered for call:', callSid);
}

export function wasSummarySent(callSid) { return getSession(callSid).summarySent === true; }

// Optional TTL cleanup to avoid memory growth
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 2 * 60 * 60 * 1000); // 2h
setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions.entries()) {
    if (now - (s.createdAt || 0) > SESSION_TTL_MS) sessions.delete(sid);
  }
}, 30 * 60 * 1000).unref();
