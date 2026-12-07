import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const load = createRequire(join(root, 'package.json'));

// Run this suite under the proved per-process network-denying sandbox. Every
// application child proves that denial before importing the code under test.
const prefix = `
import assert from 'node:assert/strict';
import net from 'node:net';
await new Promise((resolve, reject) => {
  const socket = net.connect({ host: '127.0.0.1', port: 9 });
  const timer = setTimeout(() => { socket.destroy(); reject(new Error('network denial timed out')); }, 1000);
  socket.once('connect', () => { clearTimeout(timer); socket.destroy(); reject(new Error('network unexpectedly available')); });
  socket.once('error', error => {
    clearTimeout(timer);
    if (error.code === 'EPERM' || error.code === 'EACCES') resolve();
    else reject(new Error('expected permission denial, received ' + error.code));
  });
});
assert.match(process.version, /^v22\\./);
`;

function child(body, environment = {}) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', prefix + body], {
    cwd: root,
    env: { PATH: '/usr/bin:/bin', NODE_ENV: 'test', ...environment },
    timeout: 12000,
    maxBuffer: 2 * 1024 * 1024,
    encoding: 'utf8'
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.signal, null, 'child must finish without a timeout or leaked process');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const lines = result.stdout.split('\n').filter(line => line.startsWith('RESULT '));
  assert.equal(lines.length, 1, 'the child must report one completed contract');
  return JSON.parse(lines[0].slice(7));
}

function versionAt(parent, name) {
  let directory = dirname(parent.resolve(name));
  for (;;) {
    try {
      const metadata = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
      if (metadata.name === name) return metadata.version;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const next = dirname(directory);
    assert.notEqual(next, directory, `package root not found for ${name}`);
    directory = next;
  }
}

test('the required runtime and actual SDK consumer resolutions are patched', () => {
  assert.match(process.version, /^v22\./);
  const parent = name => createRequire(load.resolve(name));
  for (const [consumer, dependency, expected] of [
    ['twilio', 'axios', '1.22.0'],
    ['axios', 'follow-redirects', '1.16.2'],
    ['axios', 'form-data', '4.0.6'],
    ['express', 'body-parser', '1.20.9'],
    ['express', 'proxy-addr', '2.0.8'],
    ['minimatch', 'brace-expansion', '5.0.12'],
    ['@deepgram/sdk', 'ws', '8.23.0']
  ]) assert.equal(versionAt(parent(consumer), dependency), expected, `${consumer} -> ${dependency}`);
  assert.equal(versionAt(load, 'nodemailer'), '10.6.4');
  assert.equal(versionAt(load, 'ws'), '8.23.0');
});

test('Express retains the real proxy trust regression and ordinary subnet controls', () => {
  const expressRequire = createRequire(load.resolve('express'));
  const proxyaddr = expressRequire('proxy-addr');
  const ordinary = proxyaddr.compile(['10.0.0.0/8']);
  assert.equal(ordinary('10.1.2.3', 0), true);
  assert.equal(ordinary('203.0.113.10', 0), false);
  let malformed;
  try { malformed = proxyaddr.compile(['::ffff:10.0.0.0/8']); }
  catch (error) { assert.ok(error instanceof Error); }
  if (malformed) {
    assert.equal(malformed('203.0.113.10', 0), false);
    assert.equal(proxyaddr({ socket: { remoteAddress: '203.0.113.10' },
      headers: { 'x-forwarded-for': '198.51.100.55' } }, malformed), '203.0.113.10');
  }
});

const sender = 'sender@example.invalid';
const fallback = 'fallback@example.invalid';
const mailCases = [
  { name: 'App Password and explicit recipient', kind: 'password', to: 'explicit@example.invalid' },
  { name: 'complete OAuth2 wins over App Password', kind: 'oauth', to: 'explicit@example.invalid' },
  { name: 'incomplete OAuth2 falls back to App Password', kind: 'incomplete', to: 'explicit@example.invalid' },
  { name: 'EMAIL_TO fallback', kind: 'password' },
  { name: 'Unicode message and existing truncation limits', kind: 'password', long: true },
  { name: 'disabled email never constructs a transport', kind: 'disabled' },
  { name: 'missing credentials remain nonfatal', kind: 'missing' },
  { name: 'permanent EAUTH is not retried', kind: 'password', fault: 'permanent' },
  { name: 'transient timeout retries once and composes', kind: 'password', fault: 'once' },
  { name: 'repeated timeout stops after two attempts', kind: 'password', fault: 'always' }
];

for (const scenario of mailCases) {
  test(`actual sendEmail: ${scenario.name}`, () => {
    const environment = { EMAIL_TO: fallback };
    if (scenario.kind !== 'missing') Object.assign(environment, {
      GMAIL_USER: sender, GMAIL_APP_PASSWORD: 'synthetic-app-password'
    });
    if (scenario.kind === 'oauth') Object.assign(environment, {
      GMAIL_CLIENT_ID: 'synthetic-client', GMAIL_CLIENT_SECRET: 'synthetic-client-secret',
      GMAIL_REFRESH_TOKEN: 'synthetic-refresh-token'
    });
    if (scenario.kind === 'incomplete') environment.GMAIL_CLIENT_ID = 'synthetic-client';
    if (scenario.kind === 'disabled') environment.DISABLE_EMAIL = 'true';
    const result = child(`
import nodemailer from 'nodemailer';
const scenario = ${JSON.stringify(scenario)};
const realCreate = nodemailer.createTransport.bind(nodemailer);
let creates = 0, attempts = 0, composed = false, interpreted = false;
const subject = scenario.long ? 'Résumé '.repeat(40) : 'Résumé — synthetic call summary';
const html = scenario.long ? '<p>' + 'é'.repeat(500100) + '</p>' : '<p>Résumé — fictional caller</p>';
function decodeQuoted(value) {
  return Buffer.from(value.replace(/=\\r?\\n/g, '').replace(/=([0-9a-f]{2})/gi,
    (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8');
}
function decodeSubject(value) {
  return value.replace(/\\?=\\s+(?==\\?)/g, '?=').replace(/=\\?utf-8\\?([bq])\\?([^?]*)\\?=/gi,
    (_, encoding, data) => encoding.toLowerCase() === 'b'
      ? Buffer.from(data, 'base64').toString('utf8') : decodeQuoted(data.replace(/_/g, ' ')));
}
nodemailer.createTransport = options => {
  creates++;
  // Exercise the REAL Gmail SMTP constructor with exactly the options selected
  // by the unchanged application, without connecting, verifying, or sending.
  const gmail = realCreate(options);
  const smtp = gmail.transporter;
  assert.equal(smtp.name, 'SMTP');
  assert.equal(smtp.options.host, 'smtp.gmail.com');
  assert.equal(smtp.options.port, 465);
  assert.equal(smtp.options.secure, true);
  assert.equal(smtp.auth.user, ${JSON.stringify(sender)});
  if (scenario.kind === 'oauth') {
    assert.equal(smtp.auth.type, 'OAUTH2');
    assert.equal(smtp.auth.method, 'XOAUTH2');
    assert.equal(smtp.auth.oauth2.options.clientId, 'synthetic-client');
    assert.equal(smtp.auth.oauth2.options.clientSecret, 'synthetic-client-secret');
    assert.equal(smtp.auth.oauth2.options.refreshToken, 'synthetic-refresh-token');
    assert.equal(smtp.auth.credentials, undefined);
  } else {
    assert.equal(smtp.auth.type, 'LOGIN');
    assert.equal(smtp.auth.credentials.user, ${JSON.stringify(sender)});
    assert.equal(smtp.auth.credentials.pass, 'synthetic-app-password');
    assert.equal(smtp.auth.oauth2, undefined);
  }
  interpreted = true;
  gmail.close();
  const mismatch = realCreate({ ...options, service: 'not-a-mail-service',
    auth: { type: 'login', user: 'other@example.invalid', pass: 'other-synthetic-password' } });
  assert.notEqual(mismatch.transporter.options.host, 'smtp.gmail.com');
  assert.equal(mismatch.transporter.auth.type, 'LOGIN');
  assert.equal(mismatch.transporter.auth.credentials.user, 'other@example.invalid');
  mismatch.close();
  const stream = realCreate({ streamTransport: true, buffer: true, newline: 'unix' });
  return { async sendMail(message) {
    attempts++;
    if (scenario.fault === 'permanent' || scenario.fault === 'always' ||
        (scenario.fault === 'once' && attempts === 1)) {
      throw Object.assign(new Error('synthetic mail failure'), {
        code: scenario.fault === 'permanent' ? 'EAUTH' : 'ETIMEDOUT'
      });
    }
    assert.equal(message.from, ${JSON.stringify(sender)});
    assert.equal(message.to, scenario.to || ${JSON.stringify(fallback)});
    assert.equal(message.subject, subject.slice(0, 200));
    assert.equal(message.html, html.slice(0, 500000));
    assert.equal(message.textEncoding, 'base64');
    const info = await stream.sendMail(message);
    assert.deepEqual(info.envelope.to, [scenario.to || ${JSON.stringify(fallback)}]);
    assert.equal(info.envelope.from, ${JSON.stringify(sender)});
    const wire = info.message.toString('utf8');
    const split = wire.search(/\\r?\\n\\r?\\n/);
    assert.ok(split > 0);
    const headers = wire.slice(0, split).replace(/\\r?\\n[ \\t]+/g, ' ');
    const subjectHeader = headers.match(/^Subject: (.*)$/mi);
    assert.ok(subjectHeader);
    assert.equal(decodeSubject(subjectHeader[1].trim()), subject.slice(0, 200));
    assert.match(headers, /Content-Type: text\\/html/i);
    const body = wire.slice(split).replace(/^\\r?\\n\\r?\\n/, '');
    const transfer = headers.match(/^Content-Transfer-Encoding: (.*)$/mi)?.[1].trim().toLowerCase();
    const decoded = transfer === 'base64' ? Buffer.from(body, 'base64').toString('utf8')
      : transfer === 'quoted-printable' ? decodeQuoted(body) : body.replace(/\\r?\\n$/, '');
    assert.equal(decoded, html.slice(0, 500000));
    composed = true;
    return info;
  } };
};
const { sendEmail } = await import('./src/sendEmailGmail.js');
const output = await sendEmail({ subject, html, ...(scenario.to ? { to: scenario.to } : {}) });
const noTransport = ['disabled', 'missing'].includes(scenario.kind);
const fails = noTransport || ['permanent', 'always'].includes(scenario.fault);
if (fails) assert.equal(output, null); else assert.ok(output?.messageId);
assert.equal(creates, noTransport ? 0 : 1);
assert.equal(attempts, noTransport ? 0 : ['once', 'always'].includes(scenario.fault) ? 2 : 1);
assert.equal(interpreted, !noTransport);
assert.equal(composed, !fails);
console.log('RESULT ' + JSON.stringify({ creates, attempts, interpreted, composed }));
`, environment);
    assert.equal(result.interpreted, !['disabled', 'missing'].includes(scenario.kind));
  });
}

test('real Express parsers and unchanged Twilio signature middleware preserve valid/invalid controls', () => {
  const result = child(`
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import twilio from 'twilio';
import { validateTwilioSignature } from './src/utils/twilioAuth.js';
const require = createRequire(process.cwd() + '/package.json');
const parser = createRequire(require.resolve('express'))('body-parser');
async function parse(type, text) {
  const request = new PassThrough();
  request.headers = { 'content-type': type, 'content-length': String(Buffer.byteLength(text)) };
  request.method = 'POST';
  const done = new Promise(resolve => parser[type.startsWith('application/json') ? 'json' : 'urlencoded'](
    type.startsWith('application/json') ? {} : { extended: true })(request, {}, error => resolve({ error, body: request.body })));
  request.end(text);
  return done;
}
const json = await parse('application/json', JSON.stringify({ CallSid: 'fictional-call', nested: { ok: true } }));
assert.equal(json.error, undefined); assert.equal(json.body.nested.ok, true);
const form = await parse('application/x-www-form-urlencoded', 'CallSid=fictional-call&From=%2B15555550123');
assert.equal(form.error, undefined); assert.equal(form.body.From, '+15555550123');
const bad = await parse('application/json', '{'); assert.equal(bad.error.type, 'entity.parse.failed');
const path = '/twilio/voice';
const signature = twilio.getExpectedTwilioSignature(process.env.TWILIO_AUTH_TOKEN, process.env.PUBLIC_BASE_URL + path, form.body);
function check(value) {
  let next = 0, status;
  const response = { status(code) { status = code; return this; }, send() { return this; } };
  validateTwilioSignature({ originalUrl: path, body: form.body,
    headers: value ? { 'x-twilio-signature': value } : {} }, response, () => next++);
  return { next, status };
}
assert.deepEqual(check(signature), { next: 1, status: undefined });
assert.deepEqual(check('invalid-signature'), { next: 0, status: 403 });
assert.deepEqual(check(undefined), { next: 0, status: 403 });
console.log('RESULT ' + JSON.stringify({ valid: true, invalid: bad.error.type }));
`, { TWILIO_AUTH_TOKEN: 'synthetic-signing-token', PUBLIC_BASE_URL: 'https://example.invalid' });
  assert.equal(result.valid, true);
});

test('real Axios adapter, follow-redirects and multipart construction work without sockets', () => {
  const result = child(`
import { Writable, PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const twilioRequire = createRequire(require.resolve('twilio'));
const axios = twilioRequire('axios');
const axiosRequire = createRequire(twilioRequire.resolve('axios'));
const redirects = axiosRequire('follow-redirects');
const FormData = axiosRequire('form-data');
const requests = [];
const native = { request(options, callback) {
  const chunks = [];
  const record = { path: options.path, method: options.method, headers: { ...options.headers } };
  requests.push(record);
  const request = new Writable({ autoDestroy: false, write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); },
    final(done) {
      record.body = Buffer.concat(chunks).toString(); done();
      queueMicrotask(() => {
        if (request.destroyed) return;
        const response = new PassThrough();
        response.statusCode = options.path === '/redirect' ? 302 : 200;
        response.headers = response.statusCode === 302 ? { location: 'http://fixture.invalid/final' }
          : { 'content-type': 'application/json' };
        response.req = request; request.res = response;
        callback(response); response.end(JSON.stringify({ ok: true }));
      });
    } });
  request.setHeader = (name, value) => { record.headers[name] = value; };
  request.removeHeader = name => { delete record.headers[name]; };
  request.getHeader = name => record.headers[name];
  request.abort = () => request.destroy();
  request.setTimeout = () => request;
  request.setNoDelay = () => request;
  request.setSocketKeepAlive = () => request;
  return request;
} };
const wrapped = redirects.wrap({ http: native, https: native });
const response = await axios.get('http://fixture.invalid/redirect', { transport: wrapped.http, proxy: false });
assert.equal(response.status, 200); assert.equal(response.data.ok, true);
assert.deepEqual(requests.map(request => request.path), ['/redirect', '/final']);
const form = new FormData(); form.append('CallSid', 'fictional-call');
const uploaded = await axios.post('http://fixture.invalid/upload', form, { transport: wrapped.http, proxy: false });
assert.equal(uploaded.data.ok, true);
assert.match(requests.at(-1).body, /name="CallSid"/);
assert.match(requests.at(-1).body, /fictional-call/);
assert.equal(requests.at(-1).method, 'POST');
console.log('RESULT ' + JSON.stringify({ redirectRequests: 2, multipart: true }));
`);
  assert.equal(result.multipart, true);
});

test('real ws receiver preserves text, binary, fragmented text, ping and close framing', () => {
  const result = child(`
import { Receiver, Sender } from 'ws';
function frame(opcode, data, fin = true) {
  return Sender.frame(Buffer.from(data), { fin, opcode, mask: false, readOnly: true, rsv1: false });
}
const receiver = new Receiver({ isServer: false, maxPayload: 1024 });
const messages = [], pings = [];
receiver.on('message', (data, binary) => messages.push({ data: Buffer.from(data).toString('hex'), binary }));
receiver.on('ping', data => pings.push(data.toString()));
const complete = new Promise((resolve, reject) => { receiver.once('conclude', (code, reason) => resolve({ code, reason: reason.toString() })); receiver.once('error', reject); });
receiver.end(Buffer.concat([
  ...frame(1, 'hello'), ...frame(2, Buffer.from([1, 2, 3])),
  ...frame(1, 'frag', false), ...frame(0, 'ment'), ...frame(9, 'ping'),
  ...frame(8, Buffer.from([3, 232]))
]));
const close = await complete;
assert.deepEqual(messages, [{ data: Buffer.from('hello').toString('hex'), binary: false },
  { data: '010203', binary: true }, { data: Buffer.from('fragment').toString('hex'), binary: false }]);
assert.deepEqual(pings, ['ping']); assert.deepEqual(close, { code: 1000, reason: '' });
const invalid = new Receiver({ isServer: false, maxPayload: 1024 });
const rejected = new Promise(resolve => invalid.once('error', resolve));
invalid.end(Buffer.from([0x83, 0]));
assert.equal((await rejected).code, 'WS_ERR_INVALID_OPCODE');
console.log('RESULT ' + JSON.stringify({ messages: messages.length, ping: pings.length, close: close.code, invalidRejected: true }));
`);
  assert.equal(result.invalidRejected, true);
});
