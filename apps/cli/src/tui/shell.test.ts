import { describe, expect, it } from 'vitest';
import { shownLines, startShell } from './shell.ts';

const node = JSON.stringify(process.execPath);
const until = async (check: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; !check() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** A command as its shell takes it: `node -e` with a script that has no quotes of its own. */
const script = (js: string) => `${process.platform === 'win32' && process.execPath.includes(' ') ? node : process.platform === 'win32' ? process.execPath : node} -e "${js}"`;

describe('a command run with !', () => {
  it('gives its output while it runs, and how it ended', async () => {
    let seen = '';
    const run = startShell(script('console.log(1);setTimeout(()=>{console.error(2);process.exit(3)},700)'), process.cwd(), (output) => (seen = output));
    let over = false;
    void run.done.then(() => (over = true));
    await until(() => seen.includes('1'));
    expect(over).toBe(false);
    expect(await run.done).toMatchObject({ status: 3, stopped: false });
    expect((await run.done).output.replace(/\r/g, '')).toBe('1\n2');
  });

  it('stops with the programs it started', async () => {
    let seen = '';
    const child = "require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'})";
    const run = startShell(script(`const c=${child};console.log('pid '+c.pid);setInterval(()=>{},1000)`), process.cwd(), (output) => (seen = output));
    await until(() => /pid \d+/.test(seen));
    const pid = Number(/pid (\d+)/.exec(seen)![1]);
    expect(alive(pid)).toBe(true);
    run.stop();
    expect(await run.done).toMatchObject({ stopped: true });
    await until(() => !alive(pid));
  });

  it.skipIf(process.platform === 'win32')('ends a command that won’t stop when asked', async () => {
    let seen = '';
    const run = startShell(script("process.on('SIGTERM',()=>{});console.log('up');setInterval(()=>{},1000)"), process.cwd(), (output) => (seen = output));
    await until(() => seen.includes('up'));
    run.stop();
    expect(await run.done).toMatchObject({ stopped: true });
  });

  it('shows what a progress line says last', () => {
    expect(shownLines('10%\r50%\r100%\ndone\r\n', 5)).toEqual(['100%', 'done']);
  });
});
