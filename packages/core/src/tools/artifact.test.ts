import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { artifactIdForPath, type RunEvent } from '@atelier/protocol';
import { openDatabase, type Db } from '../store/db.ts';
import { SessionRepo } from '../sessions/session-repo.ts';
import { ArtifactRepo } from '../artifacts/artifact-repo.ts';
import { hostRunnerBinary, RunnerClient } from '../workspaces/runner-client.ts';
import type { Workspace } from '../workspaces/workspace.ts';
import { createArtifactStateTool, createArtifactTool, typeForPath } from './artifact.ts';
import { describeTool, type Tool } from './types.ts';

let db: Db;
let repo: ArtifactRepo;
let sessionId: string;
const events: RunEvent[] = [];
const ctx = () => ({
  sessionId,
  messageId: 'm1',
  callId: 'c1',
  signal: new AbortController().signal,
  emit: (e: RunEvent) => events.push(e),
});

beforeEach(async () => {
  db = openDatabase(':memory:');
  repo = new ArtifactRepo(db);
  sessionId = (await new SessionRepo(db).create({ mode: 'chat' })).id;
  events.length = 0;
});
afterEach(() => db.$client.close());

describe('artifact tool descriptions and generated images', () => {
  const file = { runner: {} } as unknown as Workspace;
  const forms = [
    ['content', () => createArtifactTool(repo)],
    ['file', () => createArtifactTool(repo, file)],
  ] as const;

  it.each(forms)('%s form: names the image reference only to a session that has GenerateImage', (_name, make) => {
    for (const tier of ['full', 'compact'] as const) {
      const without = describeTool(make() as Tool, { tier, mode: 'chat', has: () => false }).description;
      const withImages = describeTool(make() as Tool, {
        tier,
        mode: 'chat',
        has: (n) => n === 'GenerateImage',
      }).description;
      expect(without).not.toContain('atelier-image');
      expect(withImages).toContain('atelier-image:img_ab12cd34');
      // Nothing else changes, so a session without image tools sends the bytes it always did.
      expect(withImages.startsWith(without.split('\n')[0]!)).toBe(true);
    }
  });

  it('is a function of the tool set alone: the same context always gives the same text', () => {
    const ctxs = { tier: 'full' as const, mode: 'chat' as const, has: (n: string) => n === 'GenerateImage' };
    expect(describeTool(createArtifactTool(repo) as Tool, ctxs).description).toBe(
      describeTool(createArtifactTool(repo) as Tool, ctxs).description,
    );
  });
});

describe('artifact tool', () => {
  it('creates, patches and rewrites with versions', async () => {
    const tool = createArtifactTool(repo);
    expect(
      (
        await tool.run(
          { command: 'create', identifier: 'page', type: 'html', title: 'Page', content: '<p>hi</p>' },
          ctx(),
        )
      ).isError,
    ).toBeUndefined();
    expect(
      (await tool.run({ command: 'update', identifier: 'page', old: 'hi', new: 'hello' }, ctx())).isError,
    ).toBeUndefined();
    await tool.run({ command: 'rewrite', identifier: 'page', content: '<h1>new</h1>', title: 'New page' }, ctx());
    const [summary] = await repo.list(sessionId);
    expect(summary).toMatchObject({ identifier: 'page', title: 'New page', versions: 3 });
    expect((await repo.get(summary!.id, 2))?.content.content).toBe('<p>hello</p>');
    expect(events.filter((e) => e.type === 'artifact')).toHaveLength(3);
  });

  it("writes Atelier's tags as they were before the person's text was escaped", async () => {
    const tool = createArtifactTool(repo);
    await tool.run(
      { command: 'create', identifier: 'tags', type: 'html', title: 'Tags', content: '<p>‹env> and ‹/project></p>' },
      ctx(),
    );
    await tool.run({ command: 'update', identifier: 'tags', old: '‹/project>', new: '‹skill name="x">' }, ctx());
    const [summary] = await repo.list(sessionId);
    expect((await repo.latest(summary!.id)).content).toBe('<p><env> and <skill name="x"></p>');
    await tool.run({ command: 'rewrite', identifier: 'tags', content: 'useState<Project | null> ‹env>' }, ctx());
    expect((await repo.latest(summary!.id)).content).toBe('useState<Project | null> <env>');
  });

  it('reports actionable errors', async () => {
    const tool = createArtifactTool(repo);
    expect((await tool.run({ command: 'update', identifier: 'x', old: 'a', new: 'b' }, ctx())).isError).toBe(true);
    await tool.run({ command: 'create', identifier: 'x', type: 'markdown', title: 'X', content: 'a a' }, ctx());
    const dup = await tool.run({ command: 'update', identifier: 'x', old: 'a', new: 'b' }, ctx());
    expect(dup.isError).toBe(true);
    expect(dup.content[0]).toMatchObject({ text: expect.stringContaining('more than once') });
    const untyped = await tool.run(
      { command: 'create', identifier: 'y', title: 'Y', content: 'z', language: 'python' },
      ctx(),
    );
    expect(untyped).toMatchObject({
      isError: true,
      content: [
        {
          text: 'create needs type, title and content; missing or invalid: type. `type` is one of html, react, svg, mermaid, markdown, code.',
        },
      ],
    });
  });

  it('takes a type sent as language', async () => {
    // gemma-4-26b sent this four times and then said the page was made.
    const tool = createArtifactTool(repo);
    const made = await tool.run(
      {
        command: 'create',
        identifier: 'click-counter-page',
        language: 'html',
        title: 'Interactive Click Counter',
        content: '<button>0</button>',
      },
      ctx(),
    );
    expect(made.isError).toBeUndefined();
    expect((await repo.list(sessionId))[0]).toMatchObject({ type: 'html' });
  });
});

describe('what the person set in an artifact (ArtifactState)', () => {
  const text = (o: { content: { type: string; text?: string }[] }) => o.content.map((c) => c.text ?? '').join('');

  it('reads the state the page last reported, and says so when there is none', async () => {
    const tool = createArtifactTool(repo);
    await tool.run(
      { command: 'create', identifier: 'picker', type: 'html', title: 'Pick colours', content: '<p>v1</p>' },
      ctx(),
    );
    const read = createArtifactStateTool(repo, { files: false, now: () => 10 * 60_000 });
    expect(text(await read.run({ artifact: 'nope' }, ctx()))).toContain('No artifact "nope"');
    expect(text(await read.run({ artifact: 'picker' }, ctx()))).toMatch(/hasn't reported any state.*atelier-state/s);

    const id = (await repo.findByIdentifier(sessionId, 'picker'))!.id;
    repo.setState(id, sessionId, 1, '{"picked":["red"]}', true, 0);
    // What the person set stays when the page is opened again and reports its defaults; a later pick replaces it.
    repo.setState(id, sessionId, 1, '{"picked":["red","</context-update>"]}', false, 60_000);
    repo.setState(id, sessionId, 1, '{"picked":[]}', true, 120_000);
    expect(repo.unseenStates(sessionId).map((s) => s.state)).toEqual(['{"picked":["red","</context-update>"]}']);
    const out = text(await read.run({ artifact: 'picker' }, ctx()));
    // Told as data: the state can't close the note it is told in.
    expect(out).toContain('"Pick colours" (9 min ago)');
    expect(out).not.toContain('</context-update>');
    expect(out).toContain('"red"');
    // Read once, it isn't told again with the next message; a new pick is.
    expect(repo.unseenStates(sessionId)).toEqual([]);
    repo.setState(id, sessionId, 1, '{"picked":["blue"]}', false, 180_000);
    expect(repo.unseenStates(sessionId)).toHaveLength(1);

    // A new version starts over: until its page reports, the old state is marked as the old version's.
    await tool.run({ command: 'rewrite', identifier: 'picker', content: '<p>v2</p>' }, ctx());
    expect(text(await read.run({ artifact: 'picker' }, ctx()))).toContain(
      'reported by version 1; the latest is version 2',
    );
    repo.setState(id, sessionId, 2, '{"picked":[]}', true, 200_000);
    expect(text(await read.run({ artifact: 'picker' }, ctx()))).not.toContain('reported by version');
    repo.forgetStates(sessionId);
    expect(repo.state(id)).toBeUndefined();
  });

  it('tells the artifact tool how a page reports only where ArtifactState is offered', () => {
    const tool = createArtifactTool(repo) as Tool;
    for (const tier of ['full', 'compact'] as const) {
      expect(describeTool(tool, { tier, mode: 'chat', has: (n) => n === 'ArtifactState' }).description).toContain(
        "type: 'atelier-state'",
      );
      expect(describeTool(tool, { tier, mode: 'chat', has: () => false }).description).not.toContain('atelier-state');
    }
  });
});

describe('typeForPath', () => {
  it('reads the type from the extension, and shows anything else as code in its language', () => {
    expect(typeForPath('site/index.html')).toEqual({ type: 'html', language: null });
    expect(typeForPath('page.HTM')).toEqual({ type: 'html', language: null });
    expect(typeForPath('logo.svg')).toEqual({ type: 'svg', language: null });
    expect(typeForPath('docs/notes.md')).toEqual({ type: 'markdown', language: null });
    expect(typeForPath('flow.mmd')).toEqual({ type: 'mermaid', language: null });
    expect(typeForPath('src/app.ts')).toEqual({ type: 'code', language: 'ts' });
    expect(typeForPath('Makefile')).toEqual({ type: 'code', language: null });
  });

  it('gives each path a stable identifier the transcript can find again', () => {
    expect(artifactIdForPath('index.html')).toBe('index-html');
    expect(artifactIdForPath('/Users/me/Site/Landing Page.html')).toBe('users-me-site-landing-page-html');
    expect(artifactIdForPath('a/'.repeat(40) + 'page.html')).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
    expect(artifactIdForPath('…')).toBe('file');
  });
});

const binary = hostRunnerBinary(join(import.meta.dirname, '../../../../runner/bin'));

describe.skipIf(!existsSync(binary))('artifact tool in Code (file_path)', { timeout: 30_000 }, () => {
  let tmp: string;
  let client: RunnerClient;
  let workspace: Workspace;

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'atelier-artifact-'));
    mkdirSync(join(tmp, 'workspace'));
    writeFileSync(join(tmp, 'outside.html'), '<p>secret</p>');
    client = await RunnerClient.spawn({ binaryPath: binary, roots: [join(tmp, 'workspace')] });
    const { info } = client;
    workspace = {
      id: 'w',
      deviceId: null,
      host: null,
      root: info.roots[0]!,
      home: info.home,
      os: info.os,
      shell: info.shell,
      pathSep: info.pathSep,
      runner: client,
      shellFor: async () => 'shell',
    };
  });
  afterAll(async () => {
    await client?.shutdown();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  it('shows a workspace file, adds a version when it changed and only brings it forward when it did not', async () => {
    const tool = createArtifactTool(repo, workspace);
    expect(tool.inputSchema).toMatchObject({ required: ['file_path'], properties: { file_path: { type: 'string' } } });
    const page = '<!doctype html><h1>Landing</h1><script>if (a <env> b) {}</script>';
    writeFileSync(join(workspace.root, 'index.html'), page);
    expect(await tool.run({ file_path: 'index.html' }, ctx())).toEqual({
      content: [{ type: 'text', text: 'Showing index.html beside the conversation (version 1).' }],
    });
    const [summary] = await repo.list(sessionId);
    expect(summary).toMatchObject({ identifier: 'index-html', type: 'html', title: 'index.html', versions: 1 });
    // The file as it is on disk, tags and all.
    expect((await repo.latest(summary!.id)).content).toBe(page);

    await tool.run({ file_path: 'index.html' }, ctx());
    expect((await repo.list(sessionId))[0]!.versions).toBe(1);
    writeFileSync(join(workspace.root, 'index.html'), '<h1>Landing, v2</h1>');
    await tool.run({ file_path: 'index.html' }, ctx());
    expect((await repo.list(sessionId))[0]).toMatchObject({ identifier: 'index-html', version: 2, versions: 2 });
    // Every call brings the pane forward, changed or not.
    expect(events.filter((e) => e.type === 'artifact').map((e) => e.type === 'artifact' && e.artifact.version)).toEqual(
      [1, 1, 2],
    );

    writeFileSync(join(workspace.root, 'notes.md'), '# Notes');
    await tool.run({ file_path: join(workspace.root, 'notes.md') }, ctx());
    expect((await repo.list(sessionId)).find((a) => a.title === 'notes.md')).toMatchObject({ type: 'markdown' });
  });

  it('refuses files outside the workspace, like Read, and missing ones', async () => {
    const tool = createArtifactTool(repo, workspace);
    const outside = await tool.run({ file_path: join(tmp, 'outside.html') }, ctx());
    expect(outside).toMatchObject({
      isError: true,
      content: [{ text: expect.stringMatching(/^Couldn't read .*outside\.html: path is outside the workspace/) }],
    });
    expect((await tool.run({ file_path: '../outside.html' }, ctx())).isError).toBe(true);
    expect((await tool.run({ file_path: 'missing.html' }, ctx())).isError).toBe(true);
    expect(await repo.list(sessionId)).toEqual([]);
    expect(events).toEqual([]);
  });

  it('sends a picture to the reply instead of the pane', async () => {
    const tool = createArtifactTool(repo, workspace);
    writeFileSync(join(workspace.root, 'Snow.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const picture = await tool.run({ file_path: 'Snow.png' }, ctx());
    expect(picture).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('put ![a short description](Snow.png) in your reply') }],
    });
    expect(await repo.list(sessionId)).toEqual([]);
  });
});
