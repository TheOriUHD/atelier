import { execFile } from 'node:child_process';
import { chmodSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { contract, createRpcClient, type AppContract, type RpcClient, type RpcMessage } from '@atelier/protocol';

/**
 * The person's widgets on a Mac's desktop. They are drawn by an extension of their own (native/widgets-macos), which
 * macOS keeps in a sandbox and which knows no sign-in: it asks this app over a socket in the folder the two share, and
 * the app passes on the few calls widgets need, as whoever is signed in here. With the app closed, a widget goes on with
 * the copy it has.
 */
export interface WidgetLinkPort {
  post(message: unknown): void;
  close(): void;
}

export interface MacWidgetsOptions {
  /** The app group whose folder the app and its extension share. */
  group: string;
  /** The small program that has macOS make that folder and draw the widgets again: only one inside the app's bundle may. */
  helper: string;
  /** A connection to the backend, signed in as this app is; or, in words, why there is none. */
  open(deliver: (message: unknown) => void, ended: () => void): WidgetLinkPort | string;
  signedIn(): boolean;
  /** Something that is another for every sign-in, and says nothing about it: what one account's widgets kept isn't for the next. */
  account(): string | null;
  log(line: string): void;
  run?: (args: string[]) => Promise<string>;
}

const CALLS = ['widgets.list', 'widgets.sync', 'widgets.ask'] as const;
type Call = (typeof CALLS)[number];
const MOST = 1_000_000;
/** How long after a lost link a new one is tried. */
const AGAIN_MS = 5_000;

export class MacWidgets {
  private server: Server | null = null;
  private link: { rpc: RpcClient<AppContract>; port: WidgetLinkPort } | null = null;
  private soon: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private readonly options: MacWidgetsOptions) {}

  private run(args: string[]): Promise<string> {
    if (this.options.run) return this.options.run(args);
    return new Promise((resolve, reject) => execFile(this.options.helper, args, { timeout: 10_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim()))));
  }

  async start(): Promise<void> {
    const folder = await this.run(['folder', this.options.group]).catch(() => '');
    if (!folder || this.stopped) return this.options.log('widgets: no shared folder');
    const path = join(folder, 'app.sock');
    // The system allows 103 bytes for a socket's path.
    if (Buffer.byteLength(path) > 103) return this.options.log('widgets: the path to the shared folder is too long');
    try {
      rmSync(path, { force: true });
      this.server = createServer((socket) => this.serve(socket));
      this.server.on('error', (error) => this.options.log(`widgets: ${error.message}`));
      this.server.listen(path, () => {
        chmodSync(path, 0o600);
        this.follow();
      });
    } catch (error) {
      this.options.log(`widgets: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Someone signed in or out, or the app went to another server. */
  follow(): void {
    this.drop();
    if (!this.server) return;
    if (this.options.signedIn()) this.connect();
    this.redraw();
  }

  stop(): void {
    this.stopped = true;
    if (this.soon) clearTimeout(this.soon);
    if (this.retry) clearTimeout(this.retry);
    this.drop();
    this.server?.close();
    this.server = null;
  }

  private drop(): void {
    const link = this.link;
    this.link = null;
    link?.port.close();
  }

  private connect(): RpcClient<AppContract> | null {
    if (this.link) return this.link.rpc;
    let deliver: (message: RpcMessage) => void = () => {};
    let closed: () => void = () => {};
    const port = this.options.open(
      (message) => deliver(message as RpcMessage),
      () => {
        closed();
        if (this.link?.port !== port) return;
        this.link = null;
        this.again();
      },
    );
    if (typeof port === 'string') {
      this.again();
      return null;
    }
    const rpc = createRpcClient(contract, {
      send: (message) => port.post(message),
      onMessage: (handler) => ((deliver = handler), () => (deliver = () => {})),
      onClose: (handler) => ((closed = handler), () => (closed = () => {})),
    });
    rpc.on('widgets.changed', () => this.redraw());
    this.link = { rpc, port };
    return rpc;
  }

  /** After sleep or a change of network the link is gone: without a new one, no widget hears of a change any more. */
  private again(): void {
    if (this.retry || this.stopped) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      if (this.stopped || !this.server || this.link || !this.options.signedIn()) return;
      if (this.connect()) this.redraw();
    }, AGAIN_MS);
    this.retry.unref?.();
  }

  /** Several changes in a row are one redrawing. */
  private redraw(): void {
    if (this.soon) return;
    this.soon = setTimeout(() => {
      this.soon = null;
      this.run([]).catch(() => {});
    }, 400);
  }

  /** One question and one answer for each connection, each a line of JSON. */
  private serve(socket: Socket): void {
    let text = '';
    socket.setTimeout(30_000, () => socket.destroy());
    socket.on('error', () => {});
    socket.setEncoding('utf8');
    const read = (chunk: string) => {
      text += chunk;
      if (text.length > MOST) return void socket.destroy();
      const end = text.indexOf('\n');
      if (end < 0) return;
      socket.off('data', read);
      void this.answer(text.slice(0, end)).then((answer) => socket.end(`${JSON.stringify(answer)}\n`));
    };
    socket.on('data', read);
  }

  private async answer(line: string): Promise<{ result: unknown } | { error: string }> {
    try {
      const { method, params } = JSON.parse(line) as { method: string; params?: never };
      if (method === 'signedIn') return { result: this.options.signedIn() };
      if (method === 'account') return { result: this.options.account() };
      if (!CALLS.includes(method as Call)) return { error: 'Widgets can not ask for that.' };
      const rpc = this.connect();
      if (!rpc) return { error: 'Atelier is not ready.' };
      return { result: await rpc.call(method as Call, params ?? ({} as never)) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}
