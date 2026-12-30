import { mkdtempSync, readFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BROWSER_EXTENSION_IDS, BROWSER_HOST_NAME, BROWSER_PROTOCOL_VERSION, FIREFOX_EXTENSION_ID, PANEL_BLOB_MAX } from '@atelier/protocol';
import { answerBlob, browserHomes, hostManifest, hostScript, panelGate, panelParts, startBrowserBridge, type BrowserBridge } from './bridge.ts';
import { frame, readFrames } from './host.ts';

const dirs: string[] = [];
const bridges: BrowserBridge[] = [];
afterEach(() => {
  for (const b of bridges.splice(0)) b.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
// Unix socket paths stay under 104 bytes: a short temp folder.
const temp = () => {
  const d = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'atb-'));
  dirs.push(d);
  return d;
};

describe('Atelier for Chrome: the host manifest and script', () => {
  it('names the host, its script and only Atelier’s extension', () => {
    const manifest = JSON.parse(hostManifest('/x/atelier-browser-host'));
    expect(manifest).toEqual({
      name: BROWSER_HOST_NAME,
      description: expect.any(String),
      path: '/x/atelier-browser-host',
      type: 'stdio',
      allowed_origins: BROWSER_EXTENSION_IDS.map((id) => `chrome-extension://${id}/`),
    });
  });

  it('allows Atelier for Firefox by its add-on id in Firefox’s manifest', () => {
    const manifest = JSON.parse(hostManifest('/x/atelier-browser-host', true));
    expect(manifest).toEqual({ name: BROWSER_HOST_NAME, description: expect.stringContaining('Firefox'), path: '/x/atelier-browser-host', type: 'stdio', allowed_extensions: [FIREFOX_EXTENSION_ID] });
  });

  it('runs Atelier as Node with the socket and token, quoted', () => {
    const script = hostScript('darwin', "/Applications/At'elier.app/Contents/MacOS/Atelier", '/r/browser-host.cjs', '/h/.atelier/run/browser.sock', '/h/.atelier/run/browser.token');
    expect(script).toContain('ELECTRON_RUN_AS_NODE=1');
    expect(script).toContain(`'/Applications/At'\\''elier.app/Contents/MacOS/Atelier'`);
    expect(script.startsWith('#!/bin/sh\n')).toBe(true);
    expect(hostScript('win32', 'C:\\A\\Atelier.exe', 'C:\\A\\host.cjs', '\\\\.\\pipe\\atelier-browser-me', 'C:\\t')).toContain('set ELECTRON_RUN_AS_NODE=1\r\n');
    const home = 'C:\\Users\\Jörg & Co';
    const env = { USERPROFILE: home, LOCALAPPDATA: `${home}\\AppData\\Local`, USERNAME: 'Jörg & Co' };
    const odd = hostScript('win32', `${home}\\AppData\\Local\\100%\\Atelier.exe`, 'C:\\h.cjs', '\\\\.\\pipe\\atelier-browser-Jörg & Co', `${home}\\t`, env);
    expect(odd).toContain('"%LOCALAPPDATA%\\100%%\\Atelier.exe" "C:\\h.cjs" %*');
    expect(odd).toContain('set "ATELIER_BROWSER_TOKEN=%USERPROFILE%\\t"\r\n');
    expect(odd).toContain('set "ATELIER_BROWSER_SOCKET=\\\\.\\pipe\\atelier-browser-%USERNAME%"\r\n');
    expect(Buffer.byteLength(odd)).toBe(odd.length);
  });

  it.runIf(process.platform === 'win32')('starts under a user name with an umlaut, a space, an & and a %', async () => {
    const home = join(temp(), 'Jörg & Co 100%');
    mkdirSync(home, { recursive: true });
    const env = { ...process.env, USERPROFILE: home, LOCALAPPDATA: join(home, 'AppData'), APPDATA: join(home, 'Roaming') };
    const js = join(home, 'host.cjs');
    writeFileSync(js, 'process.stdout.write(JSON.stringify([process.env.ATELIER_BROWSER_TOKEN, ...process.argv.slice(2)]))');
    const script = join(home, 'host.cmd');
    writeFileSync(script, hostScript('win32', process.execPath, js, 'pipe', join(home, 'token'), env));
    const { execFile } = await import('node:child_process');
    // As a browser starts it: cmd.exe with the whole line in quotes, here in the old code page.
    const out = await new Promise<string>((resolve, reject) =>
      execFile('cmd.exe', ['/d', '/s', '/c', `"chcp 850 >nul & "${script}" "a b""`], { windowsVerbatimArguments: true, env }, (error, stdout) => (error ? reject(error) : resolve(stdout))),
    );
    expect(JSON.parse(out)).toEqual([join(home, 'token'), 'a b']);
  });

  it.skipIf(process.platform === 'win32')('knows each system’s browser folders', () => {
    const mac = browserHomes('darwin', '/Users/me').map((b) => b.dir);
    expect(mac).toContain('/Users/me/Library/Application Support/Google/Chrome');
    expect(mac).toContain('/Users/me/Library/Application Support/BraveSoftware/Brave-Browser');
    expect(browserHomes('linux', '/home/me').map((b) => b.dir)).toContain(join(process.env.XDG_CONFIG_HOME || '/home/me/.config', 'google-chrome'));
    expect(browserHomes('win32', 'C:\\Users\\me')[0]?.registry).toBe('HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts');
    expect(browserHomes('win32', 'C:\\Users\\me').find((b) => b.firefox)?.registry).toBe('HKCU\\Software\\Mozilla\\NativeMessagingHosts');
    expect(browserHomes('linux', '/home/me').find((b) => b.firefox)?.hosts).toBe('/home/me/.mozilla/native-messaging-hosts');
    expect(browserHomes('darwin', '/Users/me').find((b) => b.firefox)?.dir).toBe('/Users/me/Library/Application Support/Mozilla');
  });

  it('registers with Firefox in its own folder, allowing the add-on by id, once Firefox has run', () => {
    if (process.platform === 'win32') return;
    const mac = temp();
    mkdirSync(join(mac, 'Library', 'Application Support', 'Firefox'), { recursive: true });
    bridges.push(startBrowserBridge({ configDir: join(mac, 'config'), executable: '/bin/atelier', hostJs: '/r/host.cjs', platform: 'darwin', home: mac }));
    const written = JSON.parse(readFileSync(join(mac, 'Library', 'Application Support', 'Mozilla', 'NativeMessagingHosts', `${BROWSER_HOST_NAME}.json`), 'utf8'));
    expect(written).toMatchObject({ allowed_extensions: [FIREFOX_EXTENSION_ID], path: join(mac, 'config', 'browser', 'atelier-browser-host') });
    const linux = temp();
    mkdirSync(join(linux, 'snap', 'firefox'), { recursive: true });
    bridges.push(startBrowserBridge({ configDir: join(linux, 'config'), executable: '/bin/atelier', hostJs: '/r/host.cjs', platform: 'linux', home: linux }));
    expect(JSON.parse(readFileSync(join(linux, '.mozilla', 'native-messaging-hosts', `${BROWSER_HOST_NAME}.json`), 'utf8'))).toMatchObject({ allowed_extensions: [FIREFOX_EXTENSION_ID] });
    // Without Firefox, nothing of Mozilla's is made.
    const none = temp();
    bridges.push(startBrowserBridge({ configDir: join(none, 'config'), executable: '/bin/atelier', hostJs: '/r/host.cjs', platform: 'linux', home: none }));
    expect(existsSync(join(none, '.mozilla'))).toBe(false);
  });

  it('registers with installed browsers only, and with Chrome’s folder for Brave on a Mac', () => {
    if (process.platform === 'win32') return;
    const home = temp();
    const config = join(home, 'config');
    const brave = join(home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser');
    mkdirSync(brave, { recursive: true });
    bridges.push(startBrowserBridge({ configDir: config, executable: '/bin/atelier', hostJs: '/r/host.cjs', platform: 'darwin', home }));
    expect(existsSync(join(brave, 'NativeMessagingHosts', `${BROWSER_HOST_NAME}.json`))).toBe(true);
    expect(existsSync(join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts', `${BROWSER_HOST_NAME}.json`))).toBe(true);
    expect(existsSync(join(home, 'Library', 'Application Support', 'Microsoft Edge'))).toBe(false);
    const script = join(config, 'browser', 'atelier-browser-host');
    expect(statSync(script).mode & 0o777).toBe(0o700);
    expect(statSync(join(config, 'run', 'browser.token')).mode & 0o777).toBe(0o600);
  });

  it('leaves the browsers alone when told to', () => {
    if (process.platform === 'win32') return;
    const home = temp();
    mkdirSync(join(home, 'Library', 'Application Support', 'Google', 'Chrome'), { recursive: true });
    bridges.push(startBrowserBridge({ configDir: join(home, 'config'), executable: '/bin/atelier', hostJs: '/r/host.cjs', platform: 'darwin', home, register: false }));
    expect(existsSync(join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts'))).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('Atelier for Chrome: the socket', () => {

  const start = () => {
    const home = temp();
    const config = join(home, 'c');
    const bridge = startBrowserBridge({ configDir: config, executable: '/bin/atelier', hostJs: '/r/host.cjs', platform: process.platform, home, register: false });
    bridges.push(bridge);
    return { bridge, socket: join(config, 'run', 'browser.sock'), token: readFileSync(join(config, 'run', 'browser.token'), 'utf8') };
  };
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it('is not connected until an extension says hello with the token', async () => {
    const { bridge, socket, token } = start();
    expect(bridge.status()).toMatchObject({ connected: false, problem: expect.stringContaining('isn’t connected') });
    await expect(bridge.call('tabs.list', {})).rejects.toThrow(/isn’t connected/);
    const client = connect(socket);
    await new Promise((r) => client.on('connect', r));
    client.write(`${JSON.stringify({ auth: token })}\n${JSON.stringify({ hello: { protocol: BROWSER_PROTOCOL_VERSION, extensionVersion: '0.1.0', browser: 'Brave 1.74' } })}\n`);
    await until(() => bridge.status().connected);
    expect(bridge.status()).toEqual({ connected: true, browser: 'Brave 1.74', extensionVersion: '0.1.0', input: 'trusted' });
    // A call goes out with an id; the answer with that id settles it.
    client.setEncoding('utf8');
    client.on('data', (line: string) => {
      const request = JSON.parse(line.trim()) as { id: number; method: string };
      client.write(`${JSON.stringify({ id: request.id, result: { tabs: [{ tab: 7, url: 'https://example.com/', title: 'Example' }] } })}\n`);
    });
    await expect(bridge.call('tabs.list', {})).resolves.toEqual({ tabs: [{ tab: 7, url: 'https://example.com/', title: 'Example' }] });
    client.destroy();
    await until(() => !bridge.status().connected);
    expect(bridge.status().connected).toBe(false);
  });

  it('works in the browser used last when two are connected, and keeps a chat’s tabs where they were opened', async () => {
    let clock = 1000;
    const home = temp();
    const config = join(home, 'c');
    const bridge = startBrowserBridge({ configDir: config, executable: '/bin/atelier', hostJs: '/r/host.cjs', platform: process.platform, home, register: false, now: () => clock });
    bridges.push(bridge);
    const token = readFileSync(join(config, 'run', 'browser.token'), 'utf8');
    const seen: Record<string, string[]> = { chrome: [], firefox: [] };
    const join_ = async (name: 'chrome' | 'firefox', hello: object, tabBase: number) => {
      const client = connect(join(config, 'run', 'browser.sock'));
      await new Promise((r) => client.on('connect', r));
      client.setEncoding('utf8');
      client.on('data', (chunk: string) => {
        for (const line of chunk.split('\n').filter(Boolean)) {
          const request = JSON.parse(line) as { id: number; method: string; params: { tab?: number } };
          seen[name]!.push(`${request.method}${request.params?.tab !== undefined ? `:${request.params.tab}` : ''}`);
          const result = request.method === 'tabs.open' ? { tab: tabBase, url: 'https://example.com/', title: '' } : request.method === 'tabs.closeSession' ? { closed: 1 } : { tab: request.params.tab ?? 0, url: '', title: '' };
          client.write(`${JSON.stringify({ id: request.id, result })}\n`);
        }
      });
      client.write(`${JSON.stringify({ auth: token })}\n${JSON.stringify({ hello })}\n`);
      return client;
    };
    const chrome = await join_('chrome', { protocol: BROWSER_PROTOCOL_VERSION, extensionVersion: '0.3.0', browser: 'Google Chrome 142', input: 'trusted' }, 100);
    await until(() => bridge.status().connected);
    clock = 2000;
    const firefox = await join_('firefox', { protocol: BROWSER_PROTOCOL_VERSION, extensionVersion: '0.3.0', browser: 'Firefox 158', input: 'page' }, 7);
    await until(() => bridge.status().browser === 'Firefox 158');
    // The one that came last is in use until a window says otherwise; the other is listed.
    expect(bridge.status()).toEqual({ connected: true, browser: 'Firefox 158', extensionVersion: '0.3.0', input: 'page', others: [{ browser: 'Google Chrome 142', extensionVersion: '0.3.0' }] });
    await bridge.call('tabs.open', { url: 'https://example.com/', session: { id: 'chat-1', title: 'Shopping' } });
    // The person goes back to Chrome: new work goes there, chat-1's tab stays in Firefox.
    clock = 3000;
    chrome.write(`${JSON.stringify({ focus: true })}\n`);
    await until(() => bridge.status().browser === 'Google Chrome 142');
    await bridge.call('page.read', { tab: 7 });
    await bridge.call('tabs.open', { url: 'https://example.org/', session: { id: 'chat-2', title: 'Train times' } });
    await bridge.call('tabs.list', { session: 'chat-1' });
    expect(seen.firefox).toEqual(['tabs.open', 'page.read:7', 'tabs.list']);
    expect(seen.chrome).toEqual(['tabs.open']);
    // Deleting a chat closes its tabs in every browser.
    await expect(bridge.call('tabs.closeSession', { session: 'chat-1' })).resolves.toEqual({ closed: 2 });
    // Firefox goes: Chrome stays connected and takes the calls.
    firefox.destroy();
    await until(() => !bridge.status().others);
    expect(bridge.status()).toMatchObject({ connected: true, browser: 'Google Chrome 142' });
    chrome.destroy();
  });

  it('drops a connection without the right token', async () => {
    const { bridge, socket } = start();
    const client = connect(socket);
    await new Promise((r) => client.on('connect', r));
    const closed = new Promise((r) => client.on('close', r));
    client.write(`${JSON.stringify({ auth: 'nope' })}\n${JSON.stringify({ hello: { protocol: 1, extensionVersion: 'x', browser: 'y' } })}\n`);
    await closed;
    expect(bridge.status().connected).toBe(false);
  });

  it('reports an extension of another protocol version instead of using it', async () => {
    const { bridge, socket, token } = start();
    const client = connect(socket);
    await new Promise((r) => client.on('connect', r));
    client.write(`${JSON.stringify({ auth: token })}\n${JSON.stringify({ hello: { protocol: 999, extensionVersion: '9.0.0', browser: 'Chrome 140' } })}\n`);
    await until(() => bridge.status().browser !== undefined);
    expect(bridge.status()).toMatchObject({ connected: false, problem: expect.stringContaining('different version') });
    client.destroy();
  });
});

describe('Atelier for Chrome: the host’s framing', () => {
  it('reads length-prefixed messages and keeps a partial one', () => {
    const a = frame('{"hello":1}');
    const b = frame('{"id":2}');
    const both = Buffer.concat([a, b]);
    const split = readFrames(both.subarray(0, a.length + 3));
    expect(split.messages).toEqual(['{"hello":1}']);
    expect(readFrames(Buffer.concat([split.rest, both.subarray(a.length + 3)])).messages).toEqual(['{"id":2}']);
  });

  it('refuses an absurd length', () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(0xffffffff, 0);
    expect(() => readFrames(header)).toThrow(/too large/);
  });
});

describe('Atelier for Chrome: the side panel’s connection', () => {
  it('lets through what a chat window calls, and refuses the account, keys, settings and folders', () => {
    for (const method of ['chat.send', 'sessions.subscribe', 'sessions.list', 'sessions.update', 'models.list', 'prefs.get', 'settings.get', 'files.upload', 'dictation.start', 'auth.status', 'account.get']) {
      expect(panelGate({ jsonrpc: '2.0', id: 1, method, params: {} })).toEqual({ pass: true });
    }
    expect(panelGate({ jsonrpc: '2.0', method: '$/cancel', params: { id: 1 } })).toEqual({ pass: true });
    for (const method of ['settings.set', 'auth.logout', 'account.changePassword', 'users.create', 'providers.save', 'secrets.list', 'workspaces.addLocal', 'terminals.open', 'git.push', 'server.update', 'plugins.install', 'personalProviders.save']) {
      expect(panelGate({ jsonrpc: '2.0', id: 3, method, params: {} })).toEqual({ pass: false, refusal: { jsonrpc: '2.0', id: 3, error: { code: -32601, message: expect.stringContaining(method) } } });
    }
    expect(panelGate({ jsonrpc: '2.0', method: 'sessions.typing', params: {} })).toEqual({ pass: false });
    expect(panelGate('chat.send')).toEqual({ pass: false });
    expect(panelGate({ id: 1, method: 'chat.send' })).toEqual({ pass: false });
  });

  it('sends a message longer than the browser takes in one in parts', () => {
    const small = { jsonrpc: '2.0', id: 1, result: { ok: true } };
    expect(panelParts(small)).toEqual([{ message: small }]);
    const big = { jsonrpc: '2.0', id: 2, result: { text: 'é"\\'.repeat(200_000) } };
    const parts = panelParts(big);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.slice(0, -1).every((p) => !p.last)).toBe(true);
    expect(parts.at(-1)!.last).toBe(true);
    // Each part, as the native message it goes in, stays well under the browser's 1 MB.
    for (const part of parts) expect(Buffer.byteLength(JSON.stringify({ panel: { id: 'p', ...part } }))).toBeLessThan(1_000_000);
    expect(JSON.parse(parts.map((p) => p.part).join(''))).toEqual(big);
  });

  if (process.platform === 'win32') return;
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it('opens a backend connection for each panel, relays both ways, refuses the rest and closes it with the panel', async () => {
    const home = temp();
    const config = join(home, 'c');
    const links: { posted: unknown[]; closed: boolean; deliver: (m: unknown) => void; ended: () => void }[] = [];
    let refuse = '';
    const revealed: unknown[] = [];
    const bridge = startBrowserBridge({
      configDir: config,
      executable: '/bin/atelier',
      hostJs: '/r/host.cjs',
      register: false,
      openPanel: (deliver, ended) => {
        if (refuse) return refuse;
        const link = { posted: [] as unknown[], closed: false, deliver, ended };
        links.push(link);
        return { post: (m) => void link.posted.push(m), close: () => void (link.closed = true) };
      },
      revealFromPanel: (reveal) => void revealed.push(reveal),
      readBlob: async (sha) => (sha === 'a'.repeat(64) ? { mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) } : undefined),
      artifactBase: async () => 'http://127.0.0.1:5555/',
    });
    bridges.push(bridge);
    const token = readFileSync(join(config, 'run', 'browser.token'), 'utf8');
    const client = connect(join(config, 'run', 'browser.sock'));
    await new Promise((r) => client.on('connect', r));
    client.setEncoding('utf8');
    const heard: Record<string, unknown>[] = [];
    let rest = '';
    client.on('data', (chunk: string) => {
      rest += chunk;
      const lines = rest.split('\n');
      rest = lines.pop()!;
      for (const line of lines.filter(Boolean)) heard.push(JSON.parse(line) as Record<string, unknown>);
    });
    const send = (m: object) => client.write(`${JSON.stringify(m)}\n`);
    send({ auth: token });
    send({ hello: { protocol: BROWSER_PROTOCOL_VERSION, extensionVersion: '0.4.0', browser: 'Google Chrome 143', input: 'trusted' } });

    send({ panel: { id: 'p1', open: true } });
    await until(() => heard.length > 0);
    // Opened, with where the app serves the artifact pages.
    expect(heard.shift()).toEqual({ panel: { id: 'p1', opened: true, artifacts: 'http://127.0.0.1:5555/' } });
    expect(links).toHaveLength(1);

    // A chat's call goes through; a refused one is answered here and never reaches the backend.
    send({ panel: { id: 'p1', message: { jsonrpc: '2.0', id: 1, method: 'chat.send', params: { sessionId: 's', parts: [] } } } });
    send({ panel: { id: 'p1', message: { jsonrpc: '2.0', id: 2, method: 'settings.set', params: {} } } });
    await until(() => heard.length > 0 && links[0]!.posted.length > 0);
    expect(links[0]!.posted).toEqual([{ jsonrpc: '2.0', id: 1, method: 'chat.send', params: { sessionId: 's', parts: [] } }]);
    expect(heard.shift()).toEqual({ panel: { id: 'p1', message: { jsonrpc: '2.0', id: 2, error: { code: -32601, message: expect.stringContaining('settings.set') } } } });

    // A stored file: the app answers itself, the backend never hears it.
    send({ panel: { id: 'p1', message: { jsonrpc: '2.0', id: 'b1', method: 'panel.blob', params: { sha256: 'a'.repeat(64) } } } });
    send({ panel: { id: 'p1', message: { jsonrpc: '2.0', id: 'b2', method: 'panel.blob', params: { sha256: 'b'.repeat(64) } } } });
    await until(() => heard.length >= 2);
    expect(heard.splice(0, 2)).toEqual([
      { panel: { id: 'p1', message: { jsonrpc: '2.0', id: 'b1', result: { mime: 'image/png', dataBase64: 'AQID' } } } },
      { panel: { id: 'p1', message: { jsonrpc: '2.0', id: 'b2', error: { code: -32004, message: expect.any(String) } } } },
    ]);
    expect(links[0]!.posted).toHaveLength(1);

    // From the backend: answers and events go on, a long one in parts.
    links[0]!.deliver({ jsonrpc: '2.0', id: 1, result: { userMessageId: 'm' } });
    links[0]!.deliver({ jsonrpc: '2.0', method: 'session.event', params: { sessionId: 's', seq: 1, event: {} } });
    const long = { jsonrpc: '2.0', id: 3, result: { text: 'x'.repeat(300_000) } };
    links[0]!.deliver(long);
    await until(() => heard.length >= 5);
    expect(heard.splice(0, 2)).toEqual([
      { panel: { id: 'p1', message: { jsonrpc: '2.0', id: 1, result: { userMessageId: 'm' } } } },
      { panel: { id: 'p1', message: { jsonrpc: '2.0', method: 'session.event', params: { sessionId: 's', seq: 1, event: {} } } } },
    ]);
    const pieces = heard.splice(0, 3) as { panel: { part: string; last?: true } }[];
    expect(pieces.map((p) => !!p.panel.last)).toEqual([false, false, true]);
    expect(JSON.parse(pieces.map((p) => p.panel.part).join(''))).toEqual(long);

    // "Open in Atelier": the app's window is asked to show the chat; anything odd in it is left out.
    send({ panel: { id: 'p1', reveal: { session: 'abc-1' } } });
    send({ panel: { id: 'p1', reveal: { session: '../x', settings: 'computer' } } });
    await until(() => revealed.length >= 2);
    expect(revealed).toEqual([{ session: 'abc-1' }, { settings: 'computer' }]);

    // The backend connection ends (the app restarts its backend): the panel hears so.
    links[0]!.ended();
    await until(() => heard.length > 0);
    expect(heard.shift()).toEqual({ panel: { id: 'p1', closed: true } });

    // Without a sign-in the app says why, and nothing opens.
    refuse = 'Sign in to the Atelier app first.';
    send({ panel: { id: 'p2', open: true } });
    await until(() => heard.length > 0);
    expect(heard.shift()).toEqual({ panel: { id: 'p2', closed: true, problem: 'Sign in to the Atelier app first.' } });
    refuse = '';

    // A panel that closes takes its connection with it, and so does the browser going away.
    send({ panel: { id: 'p3', open: true } });
    send({ panel: { id: 'p4', open: true } });
    await until(() => links.length === 3);
    send({ panel: { id: 'p3', close: true } });
    await until(() => links[1]!.closed);
    expect([links[1]!.closed, links[2]!.closed]).toEqual([true, false]);
    client.destroy();
    await until(() => links[2]!.closed);
    expect(links[2]!.closed).toBe(true);
  });
});

describe('stored files for the side panel', () => {
  const file = (bytes: number) => async () => ({ mime: 'video/mp4', bytes: new Uint8Array(bytes) });
  it('sends a file’s bytes, and refuses a bad name, a missing file and one too large', async () => {
    expect(await answerBlob({ id: 1, params: { sha256: 'c'.repeat(64) } }, file(2))).toEqual({ jsonrpc: '2.0', id: 1, result: { mime: 'video/mp4', dataBase64: 'AAA=' } });
    expect(await answerBlob({ id: 2, params: { sha256: '../etc' } }, file(2))).toMatchObject({ id: 2, error: { code: -32602 } });
    expect(await answerBlob({ id: 3, params: { sha256: 'c'.repeat(64) } }, async () => undefined)).toMatchObject({ id: 3, error: { code: -32004 } });
    expect(await answerBlob({ id: 4, params: { sha256: 'c'.repeat(64) } }, file(PANEL_BLOB_MAX + 1))).toMatchObject({ id: 4, error: { code: -32005 } });
    expect(await answerBlob({ id: 5, params: { sha256: 'c'.repeat(64) } }, undefined)).toMatchObject({ id: 5, error: { code: -32601 } });
  });
});
