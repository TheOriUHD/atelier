/**
 * Web Push: a notification to a browser whose page is closed. The message is encrypted for that browser alone (RFC 8291,
 * aes128gcm), so the browser maker's push service, which carries it, can't read it; the server signs that it is the one
 * the browser subscribed to (VAPID, RFC 8292).
 */
import { createCipheriv, createECDH, createPrivateKey, createSign, hkdfSync, randomBytes } from 'node:crypto';

export interface PushTarget {
  endpoint: string;
  /** The browser's public key and shared secret, base64url. */
  p256dh: string;
  auth: string;
}

/** The server's own key pair, base64url: the raw public point (what browsers subscribe with) and the private scalar. */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

const RECORD_SIZE = 4096;
/** What fits one record with its padding mark and tag, and what every push service takes. */
export const PUSH_MAX_BYTES = 3_000;

export function createVapidKeys(): VapidKeys {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: ecdh.getPublicKey('base64url'), privateKey: ecdh.getPrivateKey('base64url').padStart(43, 'A') };
}

/** `fixed` is for the RFC's test vector only: a real message has a new key and salt each time. */
export function encryptPush(target: Pick<PushTarget, 'p256dh' | 'auth'>, message: Buffer, fixed?: { privateKey: Buffer; salt: Buffer }): Buffer {
  const browserKey = Buffer.from(target.p256dh, 'base64url');
  const ecdh = createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const ownKey = ecdh.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const hkdf = (secret: Buffer, salted: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync('sha256', secret, salted, info, length));
  const ikm = hkdf(ecdh.computeSecret(browserKey), Buffer.from(target.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), browserKey, ownKey]), 32);
  const cipher = createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_SIZE);
  // 2: the last (here only) record.
  return Buffer.concat([salt, size, Buffer.from([ownKey.length]), ownKey, cipher.update(Buffer.concat([message, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

export function vapidHeader(endpoint: string, keys: VapidKeys, now: number): string {
  const point = Buffer.from(keys.publicKey, 'base64url');
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'), d: keys.privateKey } });
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  // The contact is the project's site, never the person running the server.
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://atelierhq.dev' })}`;
  return `vapid t=${body}.${createSign('sha256').update(body).sign({ key, dsaEncoding: 'ieee-p1363' }, 'base64url')}, k=${keys.publicKey}`;
}

export function pushRequest(target: PushTarget, payload: object, keys: VapidKeys, now = Date.now()): RequestInit {
  return {
    method: 'POST',
    headers: { Authorization: vapidHeader(target.endpoint, keys, now), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body: new Uint8Array(encryptPush(target, Buffer.from(JSON.stringify(payload)))),
  };
}
