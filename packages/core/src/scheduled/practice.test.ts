import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DeviceNotice } from '@atelier/protocol';
import { openDatabase, type Db } from '../store/db.ts';
import { users } from '../store/schema.ts';
import { PracticeService } from './practice.ts';

let db: Db;
let now: number;
let notices: DeviceNotice[];
let practice: PracticeService;
const go = (iso: string) => {
  now = Date.parse(iso);
  return practice.look();
};
const riga = { topic: 'Capitals', question: 'Capital of Latvia?', options: ['Riga', 'Vilnius'], answer: 0 };

beforeEach(async () => {
  db = openDatabase(':memory:');
  now = Date.parse('2026-12-22T21:00:00Z');
  notices = [];
  for (const id of ['ada', 'ben']) await db.insert(users).values({ id, username: id, role: 'user', passwordHash: 'x', timeZone: 'UTC', createdAt: 0, updatedAt: 0 } as typeof users.$inferInsert);
  practice = new PracticeService({ db, now: () => now, notify: async (_u, n) => void notices.push(n), changed: () => {}, warn: (m, e) => { throw e ?? new Error(m); } });
});
afterEach(() => db.$client.close());

it('brings a question back the next day, once and in the daytime, then after longer gaps until it is learned', async () => {
  expect(await practice.add('ada', [riga, { ...riga, question: 'Out of range', answer: 5 }])).toBe(1);
  expect(await practice.list('ada')).toMatchObject({ due: [], total: 1 });
  await go('2026-12-23T04:00:00Z');
  await go('2026-12-23T13:30:00Z');
  await go('2026-12-23T14:30:00Z');
  expect(notices).toMatchObject([{ title: 'A question to practise', body: 'Capital of Latvia?' }]);
  const [card] = (await practice.list('ada')).due;
  // Someone else can't answer it.
  await practice.answer('ben', card!.id, true);
  expect((await practice.list('ada')).due).toHaveLength(1);
  const gaps: number[] = [];
  for (let i = 0; i < 6; i++) {
    await practice.answer('ada', card!.id, true);
    const { nextAt, total } = await practice.list('ada');
    if (!total) break;
    gaps.push(Math.round((nextAt! - now) / 86_400_000));
    now = nextAt!;
  }
  expect(gaps).toEqual([3, 7, 16, 35, 80]);
  expect(await practice.list('ada')).toEqual({ due: [], total: 0, nextAt: null });
});

it('starts over after a wrong answer, and when the same question is added again', async () => {
  await practice.add('ada', [riga]);
  now += 86_400_000;
  const [card] = (await practice.list('ada')).due;
  await practice.answer('ada', card!.id, true);
  await practice.answer('ada', card!.id, false);
  expect((await practice.list('ada')).nextAt).toBeLessThan(now + 86_400_000);
  await practice.add('ada', [riga]);
  expect((await practice.list('ada')).total).toBe(1);
});
