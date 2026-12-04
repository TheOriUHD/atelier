/**
 * Utility process entry for server mode: there is no local backend. Each renderer connection is relayed
 * to the server named in argv, and the device link lends this machine to the person's sessions there
 * (ARCHITECTURE §21): its runner for trusted folders, and what they allowed here (scratch folders, SSH hosts, model
 * servers, its ChatGPT window).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DeviceInfo, runnerBinaryName } from '@atelier/protocol';
import type { BackendRequest, BackendToMain, MainToBackend } from './bridge.ts';
import { createDeviceLink, deviceServices, diagnose, readLending, readTrustedFolders, type LinkProblem } from '@atelier/core/device';
import { createRelay } from './relay.ts';

const serverUrl = process.argv[2]!;

/** What is wrong with the way to the server, for the window's "Connecting…" screen; null once it connects. Said once, not on every retry. */
let said = '';
let diagnosing = false;
let diagnosedAt = 0;
const report = (problem: LinkProblem | null) => {
  const key = problem ? `${problem.code}|${problem.message}` : '';
  if (key === said) return;
  said = key;
  process.parentPort.postMessage({ kind: 'link', problem } satisfies BackendToMain);
};
const device = DeviceInfo.parse(JSON.parse(process.argv[3]!));
const relay = createRelay(serverUrl, undefined, {
  up: () => report(null),
  failed: (failures) => {
    // The socket's own error says nothing; one plain request to the same address says what it is. Not on the first
    // failure (a restarting server fixes itself), and not more than every 15 seconds.
    if (failures < 2 || diagnosing || Date.now() - diagnosedAt < 15_000) return;
    diagnosing = true;
    void diagnose(serverUrl)
      .then(report)
      .finally(() => {
        diagnosing = false;
        diagnosedAt = Date.now();
      });
  },
}, device.id);
// Calls to main's ChatGPT window, for a personal ChatGPT Chat on the server (main answers them as for the local backend).
let nextId = 1;
const pending = new Map<number, { resolve: (v: string) => void; reject: (e: Error) => void }>();
const chatgptChat = (operation: Extract<BackendRequest, { op: 'chatgptChat' }>['operation'], value: string) =>
  new Promise<string>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    process.parentPort.postMessage({ kind: 'req', id, op: 'chatgptChat', operation, value } satisfies BackendToMain);
  });

/** Computer use for the server's sessions: main's controller, which keeps this server's grants apart from other backends'. */
const computer = (sessionId: string, method: string, params: unknown) =>
  new Promise<string>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    process.parentPort.postMessage({ kind: 'req', id, op: 'computer', sessionId, method, params } satisfies BackendToMain);
  }).then((json) => JSON.parse(json) as unknown);

/** Atelier for Chrome for the server's sessions: main holds the extension's connection (browser/bridge.ts). */
const browser = (method: string, params: unknown) =>
  new Promise<string>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    process.parentPort.postMessage({ kind: 'req', id, op: 'browser', method, params } satisfies BackendToMain);
  }).then((json) => JSON.parse(json) as unknown);

const runnerDir = process.env.ATELIER_RUNNER_DIR;
const runnerBinary = runnerDir ? join(runnerDir, runnerBinaryName(process.platform, process.arch)) : null;
const trustedFolders = () => readTrustedFolders(process.env.ATELIER_TRUSTED_FOLDERS!);
const services = deviceServices({
  deviceName: device.name,
  lending: () => readLending(process.env.ATELIER_LENDING_FILE!, serverUrl),
  scratchDir: process.env.ATELIER_SCRATCH_DIR!,
  runnerDir: runnerDir && existsSync(join(runnerDir, 'checksums.json')) ? runnerDir : null,
  ssh: process.env.ATELIER_SSH ?? 'ssh',
  sshDir: process.env.ATELIER_SSH_DIR!,
  trustedFolders,
  chatgptChat,
  computer,
  browser,
});
const deviceLink = createDeviceLink({
  serverUrl,
  device,
  runnerBinary: runnerBinary && existsSync(runnerBinary) ? runnerBinary : null,
  trustedFolders,
  services,
});

process.parentPort.on('message', (event: { data: MainToBackend; ports: Electron.MessagePortMain[] }) => {
  const m = event.data;
  if (m.kind === 'res') {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.ok) p?.resolve(m.value);
    else p?.reject(new Error(m.error));
  } else if (m.kind === 'connect' && event.ports[0]) relay.link(event.ports[0], m.token);
  else if (m.kind === 'token') deviceLink.setToken(m.token);
  else if (m.kind === 'lending') deviceLink.lendingChanged();
  else if (m.kind === 'browsers') deviceLink.helloChanged();
  else if (m.kind === 'importing') services.allowImport();
  else if (m.kind === 'shutdown') {
    deviceLink.close({ exiting: true });
    process.exit(0);
  }
});

process.parentPort.postMessage({ kind: 'ready' } satisfies BackendToMain);
