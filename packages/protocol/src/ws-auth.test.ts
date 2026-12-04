import { describe, expect, it } from 'vitest';
import { wsAuthOf } from './device-link.ts';
import { isExtensionOrigin, WS_PROTOCOL, wsAuthProtocol } from './ws-auth.ts';

describe('signing a browser extension’s socket in through its subprotocol list', () => {
  const device = { id: '1f1c0a52-4a8e-4d7a-9f53-1d2a3b4c5d6e', name: 'Chrome on Ada’s MacBook', platform: 'chrome-extension' };

  it('carries the token and the device there and back, names with any letters included', () => {
    const entry = wsAuthProtocol({ token: 'secret-token', device });
    expect(entry).toMatch(/^atelier\.auth\.[A-Za-z0-9_-]+$/);
    expect(wsAuthOf(`${WS_PROTOCOL}, ${entry}`)).toEqual({ token: 'secret-token', device });
  });

  it('finds nothing in a header without one, or with one that doesn’t parse or check', () => {
    expect(wsAuthOf(undefined)).toBeNull();
    expect(wsAuthOf('atelier')).toBeNull();
    expect(wsAuthOf('atelier, atelier.auth.%%%')).toBeNull();
    expect(wsAuthOf(`atelier, ${wsAuthProtocol({ token: 'x', device: { ...device, id: 'not-a-uuid' } })}`)).toBeNull();
  });

  it('knows an extension’s origin', () => {
    expect(isExtensionOrigin('chrome-extension://abcdefghijklmnopabcdefghijklmnop')).toBe(true);
    expect(isExtensionOrigin('moz-extension://0b1c2d3e-aaaa-4bbb-8ccc-0123456789ab')).toBe(true);
    expect(isExtensionOrigin('https://evil.example')).toBe(false);
    expect(isExtensionOrigin('chrome-extension://abc/path')).toBe(false);
    expect(isExtensionOrigin(undefined)).toBe(false);
  });
});
