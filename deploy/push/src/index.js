/**
 * Atelier's push relay (README.md). Only the app's maker can hand messages to Apple's push service, and Atelier runs on
 * people's own servers: they send here, and this sends on. It keeps nothing. What a notification says arrives sealed for
 * the phone (packages/core/src/personal/phone-push.ts); the relay and Apple can't read it.
 *
 *   POST /v1/push  { token, sandbox, badge, kind: "alert", sealed, thread?, about? }   a notification
 *                  { token, sandbox, badge, kind: "clear", thread }            it was seen elsewhere: take it back
 *                  { token, sandbox, kind: "activity", state, sealed?, end? }  the progress on the lock screen
 *
 * 410: Apple doesn't know the phone (any more), forget it.
 */
const TOPIC = 'dev.atelierhq.mobile';
const BODY_MAX = 6_000;
/** Apple refuses more than 4 KB, and the rest of the message needs room. */
const SEALED_MAX = 3_400;
/** A step and a task, two lines each. */
const SEALED_STATE_MAX = 1_200;
/** Apple wants a signature younger than an hour, and no new one more often than every 20 minutes. */
const SIGNATURE_MS = 40 * 60_000;

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const fail = (status, error, headers) => json({ error }, status, headers);

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const encoder = new TextEncoder();

/** Apple binds a key that is limited to one app to one of its two services: test builds have their own, when there is one. */
const keyFor = (env, sandbox) =>
  sandbox && env.APNS_KEY_SANDBOX && env.APNS_KEY_ID_SANDBOX ? { id: env.APNS_KEY_ID_SANDBOX, pem: env.APNS_KEY_SANDBOX } : { id: env.APNS_KEY_ID, pem: env.APNS_KEY };

const signed = new Map();
export async function signature(env, sandbox = false, now = Date.now()) {
  const { id, pem } = keyFor(env, sandbox);
  const who = `${env.APPLE_TEAM_ID} ${id}`;
  const kept = signed.get(who);
  if (kept && now - kept.at < SIGNATURE_MS) return kept.token;
  const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = [{ alg: 'ES256', kid: id }, { iss: env.APPLE_TEAM_ID, iat: Math.floor(now / 1000) }].map((part) => base64url(encoder.encode(JSON.stringify(part)))).join('.');
  const token = `${head}.${base64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(head)))}`;
  signed.set(who, { at: now, token });
  return token;
}

const isText = (value, max, shape = /./) => typeof value === 'string' && value.length > 0 && value.length <= max && shape.test(value);
const isCount = (value) => Number.isInteger(value) && value >= 0 && value <= 9_999;
const PHASES = new Set(['working', 'waiting', 'done', 'failed']);
const BASE64 = /^[A-Za-z0-9+/]+=*$/;
const THREAD = /^[A-Za-z0-9_-]+$/;

/** Shown when the phone can't open the sealed words: what kind of news it is, never what it says. */
const PLAIN = new Map([
  ['permission', { title: 'Waiting for your OK', body: 'Atelier wants to go ahead with something and asks you first.' }],
  ['question', { title: 'A question for you', body: 'Atelier needs your answer to go on.' }],
  ['finished', { title: 'Finished', body: 'What you asked Atelier for is ready.' }],
  ['reminder', { title: 'Reminder', body: 'You asked Atelier to remind you of something.' }],
]);
const PLAIN_OTHER = { title: 'Atelier', body: 'There is something new for you.' };

/** What Apple is sent, `{ headers, payload }`; null when the message isn't one of ours. */
export function forApple(m, now = Date.now()) {
  if (!m || typeof m !== 'object' || !isText(m.token, 400, /^[0-9a-f]{32,}$/i) || typeof m.sandbox !== 'boolean') return null;
  const seconds = Math.floor(now / 1000);
  if (m.kind === 'activity') {
    const { phase, done, total, doing } = m.state ?? {};
    if (!PHASES.has(phase) || !isCount(done) || !isCount(total) || !(doing === null || isText(doing, 20, /^[a-z]+$/))) return null;
    if (m.sealed !== undefined && !isText(m.sealed, SEALED_STATE_MAX, BASE64)) return null;
    const turning = m.end === true || phase === 'waiting';
    return {
      headers: { 'apns-topic': `${TOPIC}.push-type.liveactivity`, 'apns-push-type': 'liveactivity', 'apns-priority': turning ? '10' : '5', 'apns-expiration': String(seconds + 3600) },
      payload: { aps: { timestamp: seconds, event: m.end === true ? 'end' : 'update', 'content-state': { phase, done, total, doing, ...(m.sealed ? { sealed: m.sealed } : {}) }, 'stale-date': seconds + 3600, ...(m.end === true ? { 'dismissal-date': seconds + 300 } : {}) } },
    };
  }
  if (!isCount(m.badge)) return null;
  if (m.kind === 'clear') {
    if (!isText(m.thread, 100, THREAD)) return null;
    return {
      headers: { 'apns-topic': TOPIC, 'apns-push-type': 'background', 'apns-priority': '5', 'apns-expiration': String(seconds + 86_400) },
      payload: { aps: { 'content-available': 1 }, clear: m.thread, badge: m.badge },
    };
  }
  if (m.kind !== 'alert' || !isText(m.sealed, SEALED_MAX, BASE64) || (m.thread !== undefined && !isText(m.thread, 100, THREAD))) return null;
  return {
    headers: { 'apns-topic': TOPIC, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-expiration': String(seconds + 86_400) },
    payload: { aps: { alert: PLAIN.get(m.about) ?? PLAIN_OTHER, sound: 'default', badge: m.badge, 'mutable-content': 1, ...(m.thread ? { 'thread-id': m.thread } : {}) }, sealed: m.sealed },
  };
}

/** Who asks, for the limit: a connection gets a whole /64 of IPv6 addresses, so they count as one. */
export function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const all = tail === undefined ? front : [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back];
  return `${all.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

async function push(request, env) {
  if (!env.APNS_KEY || !env.APNS_KEY_ID || !env.APPLE_TEAM_ID) return fail(503, 'The relay isn’t set up yet.');
  const address = network(request.headers.get('cf-connecting-ip') ?? '');
  if (env.ADDRESS_LIMITER && !(await env.ADDRESS_LIMITER.limit({ key: address })).success) return fail(429, 'Too many notifications. Try again in a minute.', { 'retry-after': '60' });
  if (Number(request.headers.get('content-length') ?? 0) > BODY_MAX) return fail(413, 'Too long for a notification.');
  const text = await request.text();
  if (text.length > BODY_MAX) return fail(413, 'Too long for a notification.');
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return fail(400, 'That isn’t JSON.');
  }
  // One phone has one spelling, for its limit too.
  if (typeof message?.token === 'string') message.token = message.token.toLowerCase();
  const apple = forApple(message);
  if (!apple) return fail(400, 'That isn’t a notification this relay takes.');
  if (env.PHONE_LIMITER && !(await env.PHONE_LIMITER.limit({ key: message.token })).success) return fail(429, 'Too many notifications for one phone. Try again in a minute.', { 'retry-after': '60' });
  let answer;
  try {
    answer = await fetch(`https://${message.sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com'}/3/device/${message.token}`, {
      method: 'POST',
      headers: { ...apple.headers, authorization: `bearer ${await signature(env, message.sandbox)}`, 'content-type': 'application/json' },
      body: JSON.stringify(apple.payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return fail(502, 'Apple’s push service didn’t answer.');
  }
  if (answer.ok) return json({ ok: true });
  const reason = (await answer.json().catch(() => null))?.reason ?? '';
  if (answer.status === 410 || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic') return fail(410, 'Apple doesn’t know this phone.');
  if (answer.status === 429) return fail(429, 'Too many notifications for one phone.', { 'retry-after': '60' });
  // The reason is one of Apple's fixed words, and says what to fix here.
  return fail(502, `Apple refused it${reason ? ` (${reason})` : ''}.`);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/' && request.method === 'GET') return new Response('Atelier push relay\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    if (pathname !== '/v1/push') return fail(404, 'Not found.');
    if (request.method !== 'POST') return fail(405, 'POST a notification here.', { allow: 'POST' });
    return push(request, env);
  },
};
