/**
 * Atelier's tools, offered to a running Claude Code over MCP (claude-code/service.ts). Claude Code's own tools are
 * switched off; the model calls Atelier's instead, and Atelier runs them exactly as for any other provider: its own
 * permission cards, its own results. This server only carries the call out and the result back. A call stays open,
 * as a stream with a line every few seconds, for as long as Atelier takes (a permission card can wait for hours).
 *
 * One server per backend on 127.0.0.1, one secret path per run.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ToolDef } from '../providers/types.ts';

/** A tool's result as MCP carries it. */
export interface BridgeResult {
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
  isError?: boolean;
}

/** What a run offers and how its calls are answered. */
export interface BridgeRun {
  tools(): ToolDef[];
  /** Resolves when Atelier has the result of the call the model made as `toolUseId`. */
  result(toolUseId: string, name: string, signal: AbortSignal): Promise<BridgeResult>;
}

export const MCP_SERVER = 'atelier';
/** How Claude Code names an MCP server's tool to the model. */
export const toolPrefix = `mcp__${MCP_SERVER}__`;

const KEEP_ALIVE_MS = 15_000;

interface JsonRpc {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

export class ToolBridge {
  private server: Server | null = null;
  private starting: Promise<number> | null = null;
  private readonly runs = new Map<string, BridgeRun>();

  /** Registers a run and returns the address its Claude Code connects to, and how to let go of it. */
  async open(run: BridgeRun): Promise<{ url: string; close(): void }> {
    const port = await this.listen();
    const token = randomBytes(24).toString('base64url');
    this.runs.set(token, run);
    return { url: `http://127.0.0.1:${port}/mcp/${token}`, close: () => void this.runs.delete(token) };
  }

  close(): void {
    this.runs.clear();
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.starting = null;
  }

  private listen(): Promise<number> {
    this.starting ??= new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => void this.handle(req, res).catch(() => res.destroy()));
      // Calls stay open for as long as a tool takes.
      server.requestTimeout = 0;
      server.timeout = 0;
      server.keepAliveTimeout = 0;
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        this.server = server;
        resolve((server.address() as AddressInfo).port);
      });
    });
    return this.starting;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const token = /^\/mcp\/([\w-]+)$/.exec(req.url ?? '')?.[1];
    const run = token ? this.runs.get(token) : undefined;
    if (!run) return void res.writeHead(404).end();
    // No stream from the server's side, and nothing to end: only requests and their answers.
    if (req.method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end();
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 64 * 1024 * 1024) return void res.writeHead(413).end();
    }
    let message: JsonRpc;
    try {
      message = JSON.parse(body) as JsonRpc;
    } catch {
      return void res.writeHead(400).end();
    }
    if (message.id === undefined) return void res.writeHead(202).end();
    const reply = (result: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
    const fail = (code: number, text: string) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code, message: text } }));
    switch (message.method) {
      case 'initialize':
        return void reply({ protocolVersion: typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: MCP_SERVER, version: '1' } });
      case 'ping':
        return void reply({});
      case 'tools/list':
        return void reply({ tools: run.tools().map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
      case 'tools/call': {
        const name = typeof message.params?.name === 'string' ? message.params.name : '';
        const meta = message.params?._meta as Record<string, unknown> | undefined;
        const toolUseId = typeof meta?.['claudecode/toolUseId'] === 'string' ? (meta['claudecode/toolUseId'] as string) : '';
        if (!toolUseId) return void fail(-32602, 'This server answers only calls that carry their tool use id.');
        const gone = new AbortController();
        res.on('close', () => gone.abort());
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        res.write(': waiting\n\n');
        const beat = setInterval(() => res.write(': waiting\n\n'), KEEP_ALIVE_MS);
        try {
          const result = await run.result(toolUseId, name, gone.signal);
          res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n\n`);
        } catch (e) {
          if (!gone.signal.aborted) res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true } })}\n\n`);
        } finally {
          clearInterval(beat);
        }
        return;
      }
      default:
        return void fail(-32601, `Unknown method ${message.method ?? ''}`);
    }
  }
}
