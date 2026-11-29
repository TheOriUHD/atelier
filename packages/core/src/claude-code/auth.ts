/**
 * Signing in to a Claude plan through Claude Code's own sign-in (`claude auth login`), in a configuration folder of
 * Atelier's (never the person's own `~/.claude`). Atelier starts the command and shows what it prints; the browser
 * page, the approval and the credentials are Claude Code's and Anthropic's. Atelier never reads or stores a token.
 *
 * On a desktop Claude Code opens the browser itself and takes the answer on a local port. Where there is no browser
 * (a server), the person opens the address it prints on any device and pastes the code the page shows, which goes to
 * the command's input as if typed in a terminal.
 */
import type { ChildProcess } from 'node:child_process';

export interface ClaudeAccount {
  email?: string;
  /** `max`, `pro`, …, as Claude Code reports it. */
  plan?: string;
}

export interface AuthStatus {
  signedIn: boolean;
  account?: ClaudeAccount;
  /** A sign-in is under way: the page to open, once Claude Code has printed it. */
  signingIn?: { url?: string };
  error?: string;
}

export type Spawn = (command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined>; stdio: ['pipe', 'pipe', 'pipe'] }) => ChildProcess;

const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Runs a short command of Claude Code's and returns what it printed. */
export function runOnce(spawnFn: Spawn, program: string, args: string[], options: { cwd: string; env: Record<string, string | undefined>; timeoutMs?: number }): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnFn(program, args, { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
    child.stdin?.end();
    const timer = setTimeout(() => child.kill(), options.timeoutMs ?? 20_000);
    child.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

export class ClaudeCodeAuth {
  private login: { child: ChildProcess; url?: string } | null = null;
  private error: string | undefined;
  private cached: { at: number; status: AuthStatus } | null = null;

  constructor(
    private readonly deps: {
      spawn: Spawn;
      /** The program, or null while it isn't installed. */
      program(): Promise<string | null>;
      cwd: string;
      env(): Record<string, string | undefined>;
      /** A desktop: Claude Code may open the browser itself. */
      browser: boolean;
    },
  ) {}

  /** Who is signed in, as `claude auth status` says. Asked again at most every few seconds. */
  async status(fresh = false): Promise<AuthStatus> {
    const signingIn = this.login ? { signingIn: { ...(this.login.url ? { url: this.login.url } : {}) } } : {};
    const program = await this.deps.program();
    if (!program) return { signedIn: false, ...signingIn };
    if (!fresh && this.cached && Date.now() - this.cached.at < 5_000) return { ...this.cached.status, ...signingIn, ...(this.error ? { error: this.error } : {}) };
    let status: AuthStatus;
    try {
      const out = await runOnce(this.deps.spawn, program, ['auth', 'status', '--json'], { cwd: this.deps.cwd, env: this.deps.env() });
      const parsed = JSON.parse(out.stdout || '{}') as Record<string, unknown>;
      // Only a Claude plan counts: this provider is the subscription, never API billing.
      const signedIn = parsed.loggedIn === true && parsed.authMethod === 'claude.ai';
      const email = text(parsed.email);
      const plan = text(parsed.subscriptionType);
      status = { signedIn, ...(signedIn && (email || plan) ? { account: { ...(email ? { email } : {}), ...(plan ? { plan } : {}) } } : {}) };
    } catch (e) {
      status = { signedIn: false, error: e instanceof Error ? e.message : String(e) };
    }
    this.cached = { at: Date.now(), status };
    return { ...status, ...signingIn, ...(this.error && !status.signedIn ? { error: this.error } : {}) };
  }

  /** Starts Claude Code's sign-in and returns once it has printed the page's address (or ended). */
  async signIn(): Promise<AuthStatus> {
    const program = await this.deps.program();
    if (!program) throw new Error('Claude Code is not installed yet.');
    this.cancel();
    this.error = undefined;
    // Without a browser to open, Claude Code prints the address and waits for the code.
    const env = { ...this.deps.env(), ...(this.deps.browser ? {} : { BROWSER: 'none' }) };
    const child = this.deps.spawn(program, ['auth', 'login', '--claudeai'], { cwd: this.deps.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const login: { child: ChildProcess; url?: string } = { child };
    this.login = login;
    let printed = '';
    let tail = '';
    const seen = new Promise<void>((resolve) => {
      const read = (d: Buffer) => {
        printed += d.toString();
        tail = (tail + d.toString()).slice(-600);
        const url = /https:\/\/\S+oauth\/authorize\S+/.exec(printed)?.[0];
        if (url && !login.url) {
          login.url = url;
          resolve();
        }
      };
      child.stdout?.on('data', read);
      child.stderr?.on('data', read);
      child.once('close', () => resolve());
      child.once('error', () => resolve());
      setTimeout(resolve, 15_000);
    });
    child.once('error', (e) => {
      if (this.login === login) this.login = null;
      this.error = e.message;
    });
    child.once('close', (code) => {
      if (this.login !== login) return;
      this.login = null;
      this.cached = null;
      if (code !== 0) this.error = lastLine(tail) || 'The sign-in ended without signing in.';
    });
    await seen;
    return this.status(true);
  }

  /** The code the sign-in page showed, for a sign-in started where no browser could answer by itself. */
  submitCode(code: string): void {
    if (!this.login) throw new Error('No sign-in is waiting for a code. Start it again.');
    this.login.child.stdin?.write(`${code.trim()}\n`);
  }

  cancel(): void {
    const login = this.login;
    this.login = null;
    login?.child.kill();
  }

  async signOut(): Promise<void> {
    this.cancel();
    const program = await this.deps.program();
    if (program) await runOnce(this.deps.spawn, program, ['auth', 'logout'], { cwd: this.deps.cwd, env: this.deps.env() }).catch(() => undefined);
    this.cached = null;
    this.error = undefined;
  }

  /** A request just failed for want of a sign-in: the next status asks again. */
  forget(): void {
    this.cached = null;
  }
}

function lastLine(output: string): string {
  // The prompt for the code stands in front of whatever the program printed next.
  return output.split(/\r?\n/).map((l) => l.replace(/^Paste code here[^>]*>\s*/i, '').trim()).filter((l) => l && !/oauth\/authorize/.test(l) && !/^Opening browser/i.test(l)).at(-1) ?? '';
}
