import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceNotice, ScheduledDraft, ScheduledItem } from '@atelier/protocol';
import { SessionRepo } from '../sessions/session-repo.ts';
import { openDatabase, type Db } from '../store/db.ts';
import { users } from '../store/schema.ts';
import { ScheduledService, short, type ScheduledRun } from './service.ts';

const at = (iso: string) => Date.parse(iso);
let db: Db;
let now: number;
let notices: DeviceNotice[];
let ran: ScheduledItem[];
let reminded: string[];
let answer: (item: ScheduledItem) => Promise<Omit<ScheduledRun, 'sessionId'>>;
let service: ScheduledService;
let chat: string;

const make = () =>
  new ScheduledService({
    db,
    now: () => now,
    run: async (item, _user, began) => {
      ran.push(item);
      await began(chat);
      return { sessionId: chat, ...(await answer(item)) };
    },
    remind: async (item) => void reminded.push(item.title),
    notify: async (_user, notice) => void notices.push(notice),
    changed: () => {},
    warn: (message, e) => {
      throw e ?? new Error(message);
    },
  });
const go = async (iso: string) => {
  now = at(iso);
  service.look();
  await service.idle();
  await service.idle();
};
const daily: ScheduledDraft = { kind: 'task', title: 'AI news', prompt: 'Sum up the AI news', when: { type: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], time: '07:00' } };

beforeEach(async () => {
  db = openDatabase(':memory:');
  now = at('2026-12-22T12:00:00Z');
  [notices, ran, reminded] = [[], [], []];
  answer = async () => ({ outcome: 'done', text: '## News\n**Three** things [happened](https://x.example).' });
  for (const id of ['ada', 'ben']) await db.insert(users).values({ id, username: id, role: 'user', passwordHash: 'x', createdAt: 0, updatedAt: 0 } as typeof users.$inferInsert);
  chat = (await new SessionRepo(db).create({ mode: 'chat', userId: 'ada' })).id;
  service = make();
});
afterEach(() => {
  service.dispose();
  db.$client.close();
});

describe('scheduled work', () => {
  it('runs a daily task at the person’s seven, tells them how it went, and sets the next day', async () => {
    const item = await service.create('ada', daily, 'Europe/Berlin', null);
    expect(new Date(item.nextAt!).toISOString()).toBe('2026-12-23T06:00:00.000Z');
    await go('2026-12-23T05:59:00Z');
    expect(ran).toHaveLength(0);
    await go('2026-12-23T06:00:00Z');
    expect(notices).toMatchObject([{ title: 'AI news', body: 'News Three things happened.', sessionId: chat }]);
    expect(await service.list('ada')).toMatchObject([{ runs: 1, lastResult: 'done', sessionId: chat, nextAt: at('2026-12-24T06:00:00Z') }]);
  });

  it('reminds once, late if it has to, and is then done', async () => {
    await service.create('ada', { kind: 'reminder', title: 'Call mum', prompt: 'Call mum', when: { type: 'once', date: '2026-12-22', time: '18:00' } }, 'UTC', chat);
    service.dispose();
    service = make();
    now = at('2026-12-24T09:00:00Z');
    await service.start();
    await service.idle();
    await service.idle();
    expect(reminded).toEqual(['Call mum']);
    expect(notices).toMatchObject([{ title: 'Call mum', body: '' }]);
    expect(await service.list('ada')).toMatchObject([{ status: 'done', nextAt: null }]);
    await go('2026-12-25T09:00:00Z');
    expect(notices).toHaveLength(1);
  });

  it('after a gap runs once when only a little late, and waits for the next time when very late', async () => {
    await service.create('ada', daily, 'UTC', null);
    await go('2026-12-25T09:00:00Z');
    // Due since the 23rd: skipped, on to the 26th.
    expect(ran).toHaveLength(0);
    await go('2026-12-26T09:00:00Z');
    expect(ran).toHaveLength(1);
  });

  it('looks at once for a watch, keeps what it saw for its card, and ends when there is nothing left to watch', async () => {
    const { id } = await service.create('ada', { kind: 'watch', title: 'Match', prompt: 'The score', when: { type: 'interval', minutes: 5 } }, 'UTC', null);
    let value = '0 : 0';
    let finished = false;
    answer = async () => {
      await service.report(chat, { value, finished });
      return { outcome: 'quiet', text: '' };
    };
    await go('2026-12-22T12:00:00Z');
    await go('2026-12-22T12:05:00Z');
    [value, finished] = ['1 : 0', true];
    await go('2026-12-22T12:10:00Z');
    expect(ran.map((r) => r.live?.value)).toEqual([undefined, '0 : 0', '0 : 0']);
    expect(await service.list('ada')).toMatchObject([{ id, status: 'done', nextAt: null, live: { value: '1 : 0', history: [{ value: '0 : 0' }, { value: '1 : 0' }] } }]);
    await expect(service.report(chat, { value: '2 : 0' })).rejects.toThrow('Only a scheduled run');
  });

  it('says nothing for a watch that found nothing, and pauses what keeps failing', async () => {
    await service.create('ada', { kind: 'watch', title: 'Price', prompt: 'Below 80?', when: { type: 'interval', minutes: 60 } }, 'UTC', null);
    answer = async () => ({ outcome: 'quiet', text: '' });
    await go('2026-12-22T13:00:00Z');
    expect([ran.length, notices.length]).toEqual([1, 0]);
    answer = async () => ({ outcome: 'failed', text: '', error: 'No model' });
    for (let h = 14; h < 20; h++) await go(`2026-12-22T${h}:00:00Z`);
    expect(ran).toHaveLength(6);
    expect(notices).toMatchObject([{ body: 'Paused after 5 failed runs in a row. No model' }]);
    expect(await service.list('ada')).toMatchObject([{ status: 'paused', nextAt: null, lastError: 'No model' }]);
  });

  it('doesn’t start one again that is still running, and knows which chat works on its own', async () => {
    let finish!: () => void;
    answer = () => new Promise((r) => (finish = () => r({ outcome: 'done', text: 'ok' })));
    await service.create('ada', { ...daily, when: { type: 'interval', minutes: 15 } }, 'UTC', null);
    now = at('2026-12-22T12:15:00Z');
    service.look();
    await new Promise((r) => setTimeout(r, 20));
    expect(service.runsIn(chat)).toBe(true);
    service.waiting(chat);
    expect(notices).toMatchObject([{ body: 'It needs an answer from you to go on.' }]);
    now = at('2026-12-22T12:30:00Z');
    service.look();
    await new Promise((r) => setTimeout(r, 20));
    expect(ran).toHaveLength(1);
    finish();
    await service.idle();
    expect(service.runsIn(chat)).toBe(false);
  });

  it('keeps people’s items apart and refuses times that make no sense', async () => {
    const item = await service.create('ada', daily, 'UTC', null);
    expect(await service.list('ben')).toEqual([]);
    await expect(service.remove('ben', item.id)).rejects.toThrow('no such');
    await expect(service.create('ada', { ...daily, when: { type: 'once', date: '2026-12-01', time: '09:00' } }, 'UTC', null)).rejects.toThrow('already passed');
    await expect(service.create('ada', { ...daily, when: { type: 'interval', minutes: 1 } }, 'UTC', null)).rejects.toThrow('15 minutes');
    expect(await service.update('ada', item.id, { paused: true })).toMatchObject({ status: 'paused', nextAt: null });
    expect(await service.update('ada', item.id, { paused: false })).toMatchObject({ status: 'active', nextAt: at('2026-12-23T07:00:00Z') });
  });

  it('makes one plain line of a reply', () => {
    expect(short('# Hi\n\n- **a** `b`\n\n```js\nx\n```\n![p](atelier-image:1) end')).toBe('Hi a b end');
    expect(short('word '.repeat(100)).length).toBeLessThanOrEqual(240);
  });
});
