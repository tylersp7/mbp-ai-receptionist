// src/session.js
export const sessions = new Map();

// Maximum number of sessions to prevent memory exhaustion
const MAX_SESSIONS = 1000;
const SESSION_WARNING_THRESHOLD = 800;

export function getSession(callSid) {
  let s = sessions.get(callSid);
  if (!s) {
    // Check session limit
    if (sessions.size >= MAX_SESSIONS) {
      console.error('[Session] MAX_SESSIONS limit reached, cleaning old sessions');
      cleanupOldestSessions();
    } else if (sessions.size >= SESSION_WARNING_THRESHOLD) {
      console.warn(`[Session] High session count: ${sessions.size}`);
    }
    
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
      lastActivity: Date.now(),
    };
    sessions.set(callSid, s);
  } else {
    // Update last activity
    s.lastActivity = Date.now();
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

// Session cleanup functions
function cleanupOldestSessions() {
  const sortedSessions = Array.from(sessions.entries())
    .sort((a, b) => (a[1].lastActivity || 0) - (b[1].lastActivity || 0));
  
  // Remove oldest 20% of sessions
  const toRemove = Math.ceil(sessions.size * 0.2);
  for (let i = 0; i < toRemove && i < sortedSessions.length; i++) {
    const [sid, session] = sortedSessions[i];
    // Cancel any pending summary before deletion
    if (session.summaryTimer) {
      clearTimeout(session.summaryTimer);
    }
    sessions.delete(sid);
    console.log(`[Session] Removed old session: ${sid}`);
  }
}

// Enhanced TTL cleanup with activity-based expiration
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 2 * 60 * 60 * 1000); // 2h
const INACTIVE_TTL_MS = Number(process.env.INACTIVE_TTL_MS || 30 * 60 * 1000); // 30m

setInterval(() => {
  const now = Date.now();
  let cleaned = 0;
  
  for (const [sid, s] of sessions.entries()) {
    const age = now - (s.createdAt || 0);
    const inactivity = now - (s.lastActivity || s.createdAt || 0);
    
    // Remove if too old OR inactive for too long
    if (age > SESSION_TTL_MS || inactivity > INACTIVE_TTL_MS) {
      // Cancel any pending summary before deletion
      if (s.summaryTimer) {
        clearTimeout(s.summaryTimer);
      }
      sessions.delete(sid);
      cleaned++;
    }
  }
  
  if (cleaned > 0) {
    console.log(`[Session] Cleaned ${cleaned} expired sessions, ${sessions.size} remaining`);
  }
}, 5 * 60 * 1000).unref(); // Run every 5 minutes
