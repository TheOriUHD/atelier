import { createPublicKey, createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createVapidKeys, encryptPush, vapidHeader } from './web-push.ts';

describe('web push', () => {
  it('encrypts as the example in RFC 8291 does', () => {
    const body = encryptPush(
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      Buffer.from('When I grow up, I want to be a watermelon'),
      { privateKey: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'), salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') },
    );
    expect(body.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  it('signs for the push service the browser uses, for less than a day', () => {
    const keys = createVapidKeys();
    const now = Date.parse('2026-12-22T09:00:00Z');
    const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(vapidHeader('https://push.example/send/abc', keys, now))!;
    const [head, claims, signature] = token!.split('.');
    expect(key).toBe(keys.publicKey);
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({ aud: 'https://push.example', exp: now / 1000 + 43_200, sub: 'https://atelierhq.dev' });
    const point = Buffer.from(keys.publicKey, 'base64url');
    const pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
    expect(createVerify('sha256').update(`${head}.${claims}`).verify({ key: pub, dsaEncoding: 'ieee-p1363' }, signature!, 'base64url')).toBe(true);
  });
});
