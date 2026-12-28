import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { afterEach, test } from 'node:test';
import worker, { forApple, network, signature } from './index.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const env = { APNS_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), APNS_KEY_ID: 'KEY1234567', APPLE_TEAM_ID: 'TEAM123456' };
const token = 'ab'.repeat(32);
const alert = { token, sandbox: false, badge: 2, kind: 'alert', sealed: 'c2VhbGVk', thread: 'chat-1' };

const real = globalThis.fetch;
let asked = [];
const apple = (status = 200, body = {}) => {
  asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push({ url, ...init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(body), { status });
  };
};
afterEach(() => (globalThis.fetch = real));
const send = (body, extra = {}) => worker.fetch(new Request('https://push.example/v1/push', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), { ...env, ...extra });

test('hands a notification to Apple, its words still sealed', async () => {
  apple();
  assert.equal((await send(alert)).status, 200);
  const [sent] = asked;
  assert.equal(sent.url, `https://api.push.apple.com/3/device/${token}`);
  assert.equal(sent.headers['apns-topic'], 'dev.atelierhq.mobile');
  assert.equal(sent.headers['apns-push-type'], 'alert');
  assert.equal(sent.body.sealed, alert.sealed);
  assert.deepEqual([sent.body.aps.badge, sent.body.aps['mutable-content'], sent.body.aps['thread-id']], [2, 1, 'chat-1']);
});

test('signs as Apple asks, and keeps the signature a while', async () => {
  const now = Date.now();
  const jwt = await signature(env, false, now);
  const [head, claims, sig] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'ES256', kid: 'KEY1234567' });
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, 'TEAM123456');
  assert.ok(createVerify('SHA256').update(`${head}.${claims}`).verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.equal(await signature(env, false, now + 30 * 60_000), jwt);
  assert.notEqual(await signature(env, false, now + 41 * 60_000), jwt);
});

test('a test build’s phone is asked for at Apple’s other service', async () => {
  apple();
  await send({ ...alert, sandbox: true });
  assert.match(asked[0].url, /^https:\/\/api\.sandbox\.push\.apple\.com\//);
});

test('a test build’s phone gets the key for test builds, when there is one', async () => {
  const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const both = { APNS_KEY_SANDBOX: other.privateKey.export({ type: 'pkcs8', format: 'pem' }), APNS_KEY_ID_SANDBOX: 'KEYSANDBOX' };
  const signedWith = ({ headers }, key) => {
    const [head, claims, sig] = headers.authorization.slice('bearer '.length).split('.');
    assert.ok(createVerify('SHA256').update(`${head}.${claims}`).verify({ key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
    return JSON.parse(Buffer.from(head, 'base64url')).kid;
  };
  apple();
  await send({ ...alert, sandbox: true }, both);
  await send(alert, both);
  await send({ ...alert, sandbox: true });
  assert.equal(signedWith(asked[0], other.publicKey), 'KEYSANDBOX');
  assert.equal(signedWith(asked[1], publicKey), 'KEY1234567');
  assert.equal(signedWith(asked[2], publicKey), 'KEY1234567');
});

test('takes a notification back without showing anything', () => {
  const { headers, payload } = forApple({ token, sandbox: false, badge: 0, kind: 'clear', thread: 'chat-1' });
  assert.equal(headers['apns-push-type'], 'background');
  assert.deepEqual(payload, { aps: { 'content-available': 1 }, clear: 'chat-1', badge: 0 });
});

test('moves the progress on the lock screen, and ends it', () => {
  const state = { phase: 'working', done: 2, total: 5, doing: 'run' };
  const step = forApple({ token, sandbox: false, kind: 'activity', state }, 1_000_000);
  assert.equal(step.headers['apns-topic'], 'dev.atelierhq.mobile.push-type.liveactivity');
  assert.equal(step.headers['apns-priority'], '5');
  assert.deepEqual(step.payload.aps['content-state'], state);
  const said = forApple({ token, sandbox: false, kind: 'activity', state, sealed: 'c2VhbGVk' }, 1_000_000);
  assert.deepEqual(said.payload.aps['content-state'], { ...state, sealed: 'c2VhbGVk' });
  const end = forApple({ token, sandbox: false, kind: 'activity', state: { ...state, phase: 'done', doing: null }, end: true }, 1_000_000);
  assert.deepEqual([end.payload.aps.event, end.payload.aps['dismissal-date'], end.headers['apns-priority']], ['end', 1300, '10']);
});

test('says which kind of news it is when the phone cannot open the words, and only that', () => {
  const words = (about) => forApple({ ...alert, about }).payload.aps.alert;
  const titles = ['permission', 'question', 'finished', 'reminder'].map((about) => words(about).title);
  assert.equal(new Set(titles).size, 4);
  for (const odd of [undefined, 'Read my mail', '__proto__']) assert.equal(words(odd).title, 'Atelier');
});

test('passes nothing readable on: only sealed words, fixed words and numbers', () => {
  for (const wrong of [
    { ...alert, sealed: 'plain words' },
    { ...alert, token: '../../x' },
    { ...alert, thread: 'My tax return' },
    { ...alert, badge: -1 },
    { ...alert, kind: 'other' },
    { token, sandbox: false, kind: 'activity', state: { phase: 'working', done: 0, total: 0, doing: 'Reading my mail' } },
    { ...alert, sealed: 'a'.repeat(4000) },
    { token, sandbox: false, kind: 'activity', state: { phase: 'working', done: 0, total: 0, doing: null }, sealed: 'Reading my mail' },
    { token, sandbox: false, kind: 'activity', state: { phase: 'working', done: 0, total: 0, doing: null }, sealed: 'a'.repeat(1300) },
    null,
  ])
    assert.equal(forApple(wrong), null);
});

test('says when a phone is gone, and when Apple refuses the relay itself', async () => {
  apple(410, { reason: 'Unregistered' });
  assert.equal((await send(alert)).status, 410);
  apple(400, { reason: 'BadDeviceToken' });
  assert.equal((await send(alert)).status, 410);
  apple(403, { reason: 'InvalidProviderToken' });
  const refused = await send(alert);
  assert.equal(refused.status, 502);
  assert.match((await refused.json()).error, /InvalidProviderToken/);
});

test('counts a phone and a network once, however they are written', async () => {
  apple();
  const keys = [];
  const limiter = { limit: async ({ key }) => (keys.push(key), { success: true }) };
  await send({ ...alert, token: 'AB'.repeat(32) }, { PHONE_LIMITER: limiter });
  assert.deepEqual([keys[0], asked[0].url.endsWith(token)], [token, true]);
  assert.equal(network('203.0.113.7'), '203.0.113.7');
  assert.equal(network('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(network('2001:0DB8:0001:0002::9'), '2001:db8:1:2::/64');
  assert.equal(network('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(network('::1'), '0:0:0:0::/64');
});

test('refuses what is too much, too long or not set up', async () => {
  apple();
  const full = { limit: async () => ({ success: false }) };
  assert.equal((await send(alert, { PHONE_LIMITER: full })).status, 429);
  assert.equal((await send(alert, { ADDRESS_LIMITER: full })).status, 429);
  assert.equal((await send('x'.repeat(7000))).status, 413);
  assert.equal((await send('{')).status, 400);
  assert.equal((await send(alert, { APNS_KEY: undefined })).status, 503);
  assert.equal(asked.length, 0);
});
