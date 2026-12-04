// The pages that show artifacts and inline visuals, served to the browser extension's side panel on this computer only.
// The app's window gets them from its own `atelier-artifact:` scheme; an extension page may not run their scripts (an
// artifact's inline scripts, the React runtime's `new Function`), and a browser can't reach that scheme, so the app
// serves the same files, with the same policy, at http://127.0.0.1:<port>/. They carry no data: the panel posts each
// artifact into the frame, which is sandboxed (`allow-scripts` only, an opaque origin) and may fetch nothing.

import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { artifactRuntimeCsp } from '@atelier/protocol';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};

/** The only paths served: the two pages and the built files they load (the same as the `atelier-artifact:` scheme). */
export const ARTIFACT_PATH = /^[/\\](artifact-runtime[/\\]index\.html|inline-visual\.html|assets[/\\][^/\\]+)$/;

export interface ArtifactPages {
  /** `http://127.0.0.1:<port>/` */
  base: string;
  close(): Promise<void>;
}

/** Serves `uiDir`'s artifact pages on a free port of 127.0.0.1. */
export async function startArtifactPages(uiDir: string): Promise<ArtifactPages> {
  let host = '';
  let csp = '';
  const server: Server = createServer((request, response) => {
    const send = (status: number, body: string | Buffer, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache', ...headers });
      response.end(body);
    };
    // Only this address by its own name (no page reaching it through a name of its own), and only reads.
    if (request.headers.host !== host) return send(421, 'Misdirected');
    if (request.method !== 'GET' && request.method !== 'HEAD') return send(405, 'Not allowed');
    let path: string;
    try {
      path = normalize(decodeURIComponent(new URL(request.url ?? '/', `http://${host}`).pathname));
    } catch {
      return send(400, 'Bad path');
    }
    if (!ARTIFACT_PATH.test(path)) return send(404, 'Not found');
    const file = join(uiDir, path);
    readFile(file).then(
      (bytes) => {
        const type = TYPES[extname(file)] ?? 'application/octet-stream';
        send(200, request.method === 'HEAD' ? '' : bytes, {
          'Content-Type': type,
          // The frame is sandboxed, so its module scripts are CORS requests from "null".
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          ...(type.startsWith('text/html') ? { 'Content-Security-Policy': csp } : {}),
        });
      },
      () => send(404, 'Not found'),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The artifact pages got no port.');
  host = `127.0.0.1:${address.port}`;
  csp = artifactRuntimeCsp(`http://${host}`);
  return {
    base: `http://${host}/`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
