import { describe, expect, it } from 'vitest';
import { browserDeviceFor, distinctBrowsers, type BrowserCandidate } from './browser-device.ts';

const relay = (deviceId: string, installIds: string[] = []): BrowserCandidate => ({ deviceId, direct: false, remote: true, installIds });
const direct = (deviceId: string, install: string, extra: Partial<BrowserCandidate> = {}): BrowserCandidate => ({ deviceId, direct: true, remote: true, installIds: [install], ...extra });

describe('browserDeviceFor', () => {
  it('is null with no browser online', () => {
    expect(browserDeviceFor({ candidates: [], ownDevice: 'mac' })).toBeNull();
  });

  it('prefers the named browser, then the one in use, then the own device, then the last used, then any', () => {
    const candidates = [direct('laptop', 'i1'), direct('work', 'i2'), relay('mac', ['i3']), direct('pc', 'i4')];
    expect(browserDeviceFor({ candidates, named: 'work', inSession: 'pc', ownDevice: 'mac', lastAnywhere: 'laptop' })).toBe('work');
    expect(browserDeviceFor({ candidates, inSession: 'pc', ownDevice: 'mac', lastAnywhere: 'laptop' })).toBe('pc');
    expect(browserDeviceFor({ candidates, ownDevice: 'mac', lastAnywhere: 'laptop' })).toBe('mac');
    expect(browserDeviceFor({ candidates, lastAnywhere: 'pc' })).toBe('pc');
    expect(browserDeviceFor({ candidates })).toBe('laptop');
  });

  it('skips a named or used browser that went offline, without failing', () => {
    expect(browserDeviceFor({ candidates: [direct('laptop', 'i1'), relay('mac')], named: 'gone', inSession: 'gone2', ownDevice: 'mac' })).toBe('mac');
  });

  it('takes the browser sitting on the desktop the person writes from', () => {
    const candidates = [direct('other', 'i1'), direct('chrome-on-mac', 'i2', { hostDeviceId: 'mac' })];
    expect(browserDeviceFor({ candidates, ownDevice: 'mac' })).toBe('chrome-on-mac');
  });

  it('keeps a browser closed to other devices for chats written on its computer', () => {
    const shy = direct('shy', 'i1', { remote: false, hostDeviceId: 'mac' });
    expect(browserDeviceFor({ candidates: [shy], ownDevice: 'phone' })).toBeNull();
    expect(browserDeviceFor({ candidates: [shy], ownDevice: 'shy' })).toBe('shy');
    expect(browserDeviceFor({ candidates: [shy], ownDevice: 'mac' })).toBe('shy');
    expect(browserDeviceFor({ candidates: [shy, relay('pc')], named: 'shy', inSession: 'shy', ownDevice: 'phone' })).toBe('pc');
  });

  it('offers a browser linked directly and through its desktop once, directly', () => {
    const candidates = [relay('mac', ['i1']), direct('chrome', 'i1', { hostDeviceId: 'mac' })];
    expect(distinctBrowsers(candidates).map((c) => c.deviceId)).toEqual(['chrome']);
    // The desktop stands for that same browser wherever it would be picked.
    expect(browserDeviceFor({ candidates, ownDevice: 'mac' })).toBe('chrome');
    expect(browserDeviceFor({ candidates, inSession: 'mac' })).toBe('chrome');
    // A desktop relaying another install as well stays.
    expect(distinctBrowsers([relay('mac', ['i1', 'i2']), direct('chrome', 'i1')]).map((c) => c.deviceId)).toEqual(['mac', 'chrome']);
    // An older desktop that doesn't say what it relays stays too.
    expect(distinctBrowsers([relay('mac'), direct('chrome', 'i1')]).map((c) => c.deviceId)).toEqual(['mac', 'chrome']);
  });
});
