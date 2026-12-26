/**
 * `!command` in the message box: the command runs beside the session, its output read as it comes, and stopping it
 * stops what it started too (a dev server's children), on every system.
 */
import { spawn, spawnSync } from 'node:child_process';

export interface ShellEnd {
  output: string;
  /** Null when it was ended rather than ending by itself. */
  status: number | null;
  /** The person stopped it. */
  stopped: boolean;
}

export interface ShellRun {
  done: Promise<ShellEnd>;
  /** Ends the command and its children: asked to first, made to after two seconds. `now`: made to at once (leaving). */
  stop(now?: boolean): void;
}

/** What is kept of the output while it runs: a server left running for hours doesn't fill the memory. */
const KEEP = 200_000;

export function startShell(command: string, cwd: string, onOutput: (output: string) => void): ShellRun {
  const windows = process.platform === 'win32';
  // A group of its own (not on Windows, where that would open a console window): a signal to the group reaches the children.
  const child = spawn(command, { cwd, shell: windows ? true : process.env.SHELL || 'sh', detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let stopped = false;
  let over = false;
  let force: ReturnType<typeof setTimeout> | undefined;
  let end: (status: number | null) => void = () => undefined;
  const add = (text: string) => {
    output = (output + text).slice(-KEEP);
    onOutput(output);
  };
  child.stdout.setEncoding('utf8').on('data', add);
  child.stderr.setEncoding('utf8').on('data', add);

  const signal = (name: 'SIGTERM' | 'SIGKILL') => {
    try {
      process.kill(-child.pid!, name);
    } catch {
      // Already gone.
    }
  };
  const stop = (now = false) => {
    if (over || child.pid === undefined) return;
    stopped = true;
    // A program that went its own way (a daemon) can hold the output open after the rest is gone: it isn't waited for.
    force ??= setTimeout(() => {
      if (!windows) signal('SIGKILL');
      force = setTimeout(() => end(null), 500);
    }, 2000);
    if (windows) {
      // Windows has no group to signal: taskkill ends the tree. Waited for when leaving, or it would not get to run.
      const args = ['/pid', String(child.pid), '/T', '/F'];
      if (now) spawnSync('taskkill', args, { windowsHide: true, stdio: 'ignore' });
      else spawn('taskkill', args, { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
      return;
    }
    if (now) return signal('SIGKILL');
    signal('SIGTERM');
  };
  const done = new Promise<ShellEnd>((resolve) => {
    end = (status) => {
      if (over) return;
      over = true;
      clearTimeout(force);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ output: output.replace(/\s+$/, ''), status, stopped });
    };
    child.on('error', (e) => {
      add(e.message);
      end(1);
    });
    child.on('close', (code) => end(code));
  });
  return { done, stop };
}

/** The last `n` lines as a terminal would show them: of a line drawn over again (a progress bar), what it says last. */
export function shownLines(output: string, n: number): string[] {
  const text = output.replace(/\r\n/g, '\n').replace(/\s+$/, '');
  if (!text) return [];
  return text
    .split('\n')
    .slice(-n)
    .map((l) => l.replace(/\r+$/, '').split('\r').at(-1)!);
}
