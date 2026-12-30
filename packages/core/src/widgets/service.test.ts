import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ArtifactRepo } from '../artifacts/artifact-repo.ts';
import { openDatabase, type Db } from '../store/db.ts';
import { artifacts, authSessions, sessions, users } from '../store/schema.ts';
import { createArtifactTool } from '../tools/artifact.ts';
import { createWidgetTool } from '../tools/widget.ts';
import type { ToolContext } from '../tools/types.ts';
import { OFFER_EVERY_MS, WidgetService } from './service.ts';

let dir: string;
let db: Db;
let repo: ArtifactRepo;
let service: WidgetService;
let changed: string[];
let asked: number;
let now = 1_000_000;
const pages: Record<string, () => Response> = {};
const ctx = { sessionId: 's1', messageId: 'm', callId: 'c', signal: new AbortController().signal, emit: () => {} } as unknown as ToolContext;
const CODE = `widget({ hosts: ['api.example.com'], state: { n: 0 }, view: (ctx) => Text('n ' + ctx.state.n + ' ' + (ctx.feed ? ctx.feed.title.toUpperCase() : '')) })`;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'atelier-widgets-'));
  db = openDatabase(join(dir, 'test.db'));
  for (const id of ['ada', 'bob']) await db.insert(users).values({ id, username: id, name: id, role: 'user', passwordHash: 'x', createdAt: 1, updatedAt: 1 } as typeof users.$inferInsert);
  await db.insert(sessions).values({ id: 's1', userId: 'ada', mode: 'chat', title: '', createdAt: 1, updatedAt: 1 } as typeof sessions.$inferInsert);
  repo = new ArtifactRepo(db);
  changed = [];
  asked = 0;
  service = new WidgetService({
    db,
    artifacts: repo,
    now: () => now,
    lookup: async (host) => (host === 'inside.example.com' ? ['10.0.0.1'] : ['93.184.216.34']),
    fetch: async (url) => pages[url]?.() ?? new Response('gone', { status: 404 }),
    mayRead: () => true,
    ask: async () => (asked++, 'hello'),
    changed: (userId) => changed.push(userId),
  });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
const make = (code = CODE) => repo.create({ sessionId: 's1', identifier: 'w', type: 'widget', title: 'Count', language: null, content: code, messageId: null });

it('keeps what was set the same on all devices: the later one stays', async () => {
  const { id } = await make();
  expect(await service.list('ada')).toMatchObject([{ id, title: 'Count', version: 1 }]);
  expect(await service.list('bob')).toEqual([]);
  expect(await service.sync('ada', { id })).toMatchObject({ code: CODE, state: null, feed: null });
  await service.sync('ada', { id, state: '{"n":2}', stateAt: 900 });
  expect(changed).toEqual(['ada']);
  expect(await service.sync('ada', { id, state: '{"n":1}', stateAt: 800 })).toMatchObject({ state: '{"n":2}', stateAt: 900 });
  // A clock that runs ahead counts as now.
  expect(await service.sync('ada', { id, state: '{"n":9}', stateAt: now * 5 })).toMatchObject({ state: '{"n":9}', stateAt: now });
  await expect(service.sync('bob', { id })).rejects.toThrow('no longer exists');
});

it('reads only from the hosts the script names, and never inside the network', async () => {
  pages['https://api.example.com/a'] = () => new Response('{"a":1}');
  pages['https://api.example.com/moved'] = () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } });
  const { id } = await make(CODE.replace("['api.example.com']", "['api.example.com', 'inside.example.com']"));
  let allowed = true;
  const get = (url: string) => service.fetch('ada', { id, url, method: 'GET', headers: {} }, async () => allowed);
  expect(await get('https://api.example.com/a')).toEqual({ status: 200, body: '{"a":1}' });
  await expect(get('https://evil.example/?q=1')).rejects.toThrow("not in the widget's hosts");
  await expect(get('http://api.example.com/a')).rejects.toThrow('HTTPS');
  await expect(get('https://api.example.com/moved')).rejects.toThrow('moved to');
  await expect(get('https://inside.example.com/')).rejects.toThrow();
  allowed = false;
  await expect(get('https://api.example.com/a')).rejects.toThrow('permission rules');
});

it('asks a model a limited number of times a day', async () => {
  const { id } = await make();
  // All at once, as a script could.
  const many = await Promise.allSettled(Array.from({ length: 40 }, () => service.ask('ada', id, 'Hi')));
  expect(many.filter((r) => r.status === 'fulfilled')).toHaveLength(30);
  await expect(service.ask('ada', id, 'Hi')).rejects.toThrow('30 times today');
  now += 86_400_000;
  expect(await service.ask('ada', id, 'Hi')).toBe('hello');
  expect(asked).toBe(31);
});

it('tells the assistant how a version does, and takes new content for one', async () => {
  const attempt = (code: string) => service.attempt(code, { locale: 'en', timeZone: 'UTC' }, async () => true);
  const artifact = createArtifactTool(repo, null, attempt);
  const text = async (r: Promise<{ content: { type: string }[]; isError?: boolean }>) => (await r).content.map((c) => (c as unknown as { text: string }).text).join('');
  expect(await text(artifact.run({ command: 'create', identifier: 'w', type: 'widget', title: 'W', content: 'widget({ view: () => nope })' }, ctx))).toContain("doesn't run yet");
  expect(await text(artifact.run({ command: 'rewrite', identifier: 'w', content: CODE }, ctx))).toContain('it works and fits');
  const { id } = (await service.list('ada'))[0]!;
  const tool = createWidgetTool({ offer: async () => false, guide: () => 'how', list: () => service.list('ada'), data: (_s, i, json) => service.setFeed('ada', i, json, { locale: 'en', timeZone: 'UTC' }) });
  expect(await text(tool.run({ action: 'list' }, ctx))).toContain(id);
  expect(await text(tool.run({ action: 'data', id, data: { title: 'hi' } }, ctx))).not.toContain('With this data');
  expect((await service.sync('ada', { id })).feed).toBe('{"title":"hi"}');
  expect(await text(tool.run({ action: 'data', id, data: { name: 'hi' } }, ctx))).toContain('With this data');
});

it('offers a widget rarely, whatever the model thinks fits', async () => {
  const day = 24 * 3600_000;
  const chat = (id: string, userId = 'ada') => db.insert(sessions).values({ id, userId, mode: 'chat', title: '', createdAt: 1, updatedAt: 1 } as typeof sessions.$inferInsert);
  const signIn = (id: string, userId: string, clientKind: 'web' | 'mobile' | 'desktop', userAgent = '') => db.insert(authSessions).values({ id, tokenHash: id, userId, clientKind, userAgent, createdAt: 1, lastSeenAt: 1, expiresAt: now + 10_000 * day });
  for (const id of ['s2', 's3', 's4', 's5', 's6']) await chat(id);
  const start = now;
  // Nowhere to put one: a browser, or the desktop app on Windows.
  await signIn('web', 'ada', 'web');
  await signIn('win', 'ada', 'desktop', 'Mozilla/5.0 (Windows NT 10.0) Atelier');
  expect(await service.mayOffer('ada', 's1')).toBe(false);
  await signIn('phone', 'ada', 'mobile');
  expect(await service.mayOffer('ada', 's1')).toBe(true);
  // Not twice in a chat, and not in the next one either.
  now = start + 400 * day;
  expect(await service.mayOffer('ada', 's1')).toBe(false);
  now = start + 13 * day;
  expect(await service.mayOffer('ada', 's2')).toBe(false);
  now = start + 14 * day;
  expect(await service.mayOffer('ada', 's2')).toBe(true);
  // Two that came to nothing: four weeks.
  now += 27 * day;
  expect(await service.mayOffer('ada', 's3')).toBe(false);
  now += day;
  expect(await service.mayOffer('ada', 's3')).toBe(true);
  // This one was taken up: two weeks again, and never where there is one already.
  await db.insert(artifacts).values({ id: 'w', sessionId: 's3', identifier: 'w', type: 'widget', title: 'W', createdAt: now + 5, updatedAt: now + 5 });
  now += OFFER_EVERY_MS;
  expect(await service.mayOffer('ada', 's3')).toBe(false);
  expect(await service.mayOffer('ada', 's4')).toBe(true);
  // Someone else's offers don't count.
  await chat('b1', 'bob');
  await signIn('mac', 'bob', 'desktop', 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Atelier');
  expect(await service.mayOffer('bob', 'b1')).toBe(true);
});

it('tells the assistant to keep quiet, or to say one sentence', async () => {
  const tool = (yes: boolean) => createWidgetTool({ guide: () => '', list: async () => [], data: async () => Promise.reject(new Error()), offer: async () => yes });
  const said = async (yes: boolean) => ((await tool(yes).run({ action: 'offer' }, ctx)).content[0] as { text: string }).text;
  expect(await said(true)).toContain('one short, plain sentence');
  expect(await said(false)).toContain("don't mention widgets");
  const describe = tool(true).description as (c: object) => string;
  expect(describe({ mode: 'chat', tier: 'full', has: () => true })).toContain('`offer`');
  expect(describe({ mode: 'code', tier: 'full', has: () => true })).not.toContain('`offer`');
});
