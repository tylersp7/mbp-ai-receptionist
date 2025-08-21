export const sessions = new Map();

export function getSession(callSid) {
  let s = sessions.get(callSid);
  if (!s) {
    s = { sayQueue: [] };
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

