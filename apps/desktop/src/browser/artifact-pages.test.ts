import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startArtifactPages, type ArtifactPages } from './artifact-pages.ts';

const open: ArtifactPages[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const pages of open.splice(0)) await pages.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function get(url: string, host?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers: host ? { host } : {} }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('the artifact pages for the side panel', () => {
  it('serves the two pages and their files on 127.0.0.1 with the artifact policy, and nothing else', async () => {
    const ui = mkdtempSync(join(tmpdir(), 'atelier-ui-'));
    dirs.push(ui);
    mkdirSync(join(ui, 'artifact-runtime'));
    mkdirSync(join(ui, 'assets'));
    writeFileSync(join(ui, 'artifact-runtime', 'index.html'), '<p>runtime</p>');
    writeFileSync(join(ui, 'inline-visual.html'), '<p>visual</p>');
    writeFileSync(join(ui, 'assets', 'run.js'), 'export {}');
    writeFileSync(join(ui, 'index.html'), '<p>the app</p>');
    const pages = await startArtifactPages(ui);
    open.push(pages);
    expect(pages.base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);

    const page = await get(`${pages.base}artifact-runtime/index.html`);
    expect(page.status).toBe(200);
    expect(page.body).toBe('<p>runtime</p>');
    expect(page.headers['content-security-policy']).toContain('sandbox allow-scripts');
    expect(page.headers['content-security-policy']).toContain(`script-src ${pages.base.slice(0, -1)}`);
    expect((await get(`${pages.base}inline-visual.html`)).body).toBe('<p>visual</p>');
    const script = await get(`${pages.base}assets/run.js`);
    expect(script.headers['content-type']).toContain('text/javascript');
    expect(script.headers['access-control-allow-origin']).toBe('*');

    // The app's own page, other paths and a way out of the folder are not served.
    expect((await get(`${pages.base}index.html`)).status).toBe(404);
    expect((await get(`${pages.base}assets/../index.html`)).status).toBe(404);
    expect((await get(`${pages.base}%2e%2e/%2e%2e/etc/passwd`)).status).toBe(404);
    // Reached by another name (a page rebinding one of its own to this address): refused.
    expect((await get(`${pages.base}inline-visual.html`, 'evil.example')).status).toBe(421);
  });
});
