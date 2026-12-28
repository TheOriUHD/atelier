import { expect, it } from 'vitest';
import { listPrice } from '../providers/prices.ts';
import { openDatabase } from '../store/db.ts';
import { usageEvents, users } from '../store/schema.ts';
import { priceUnpriced } from './backfill.ts';
import { UsageLimits } from './limits.ts';
import { sessionUsage } from './usage.ts';

const NOW = Date.parse('2026-12-28T10:00:00Z');

async function setup() {
  const db = openDatabase(':memory:');
  await db.insert(users).values({ id: 'ada', username: 'ada', name: 'Ada', role: 'user', passwordHash: 'x', createdAt: 0, updatedAt: 0 });
  const event = (id: string, extra: Partial<typeof usageEvents.$inferInsert> = {}) =>
    db.insert(usageEvents).values({ id, ts: NOW, userId: 'ada', sessionId: 's', providerId: 'anthropic', modelId: 'claude-opus-5-6', mode: 'code', input: 1000, output: 10_000, cacheRead: 500_000, cacheWrite: 20_000, ...extra });
  const costs = async () => Object.fromEntries((await db.select().from(usageEvents)).map((e) => [e.id, e.costUsd]));
  return { db, event, costs };
}

it('gives earlier requests their cost once the model has a price, and leaves every other row alone', async () => {
  const { db, event, costs } = await setup();
  await event('new');
  await event('priced', { costUsd: 9 });
  await event('local', { providerId: 'ollama', modelId: 'qwen4' });
  await event('picture', { modelId: 'claude-opus-5-6', images: 1, input: 0, output: 0 });
  const price = (provider: string, model: string) => (provider === 'anthropic' ? listPrice('anthropic', model) : null);
  expect(priceUnpriced(db, price)).toBe(1);
  // 1k in + 10k out + 500k read + 20k written: 0.004 + 0.2 + 0.1 + 0.1
  const now = await costs();
  expect(now.new).toBeCloseTo(0.404, 6);
  expect(now).toMatchObject({ priced: 9, local: null, picture: null });
  expect(sessionUsage(db, 's').costUsd).toBeCloseTo(9.404, 6);
  expect(priceUnpriced(db, price)).toBe(0);
});

it('prices each request by its own length', async () => {
  const { db, event, costs } = await setup();
  await event('short', { input: 1000, output: 0, cacheRead: 0, cacheWrite: 0 });
  await event('long', { input: 200_000, output: 0, cacheRead: 0, cacheWrite: 0 });
  priceUnpriced(db, () => ({ input: 1, output: 1, longContext: { above: 100_000, input: 5, output: 5 } }));
  expect(await costs()).toEqual({ short: 0.001, long: 1 });
});

it('counts for a cost limit that is already keeping score', async () => {
  const { db, event } = await setup();
  await event('a');
  const limits = new UsageLimits({ db, settings: () => ({ limits: { costUsdPerDay: 0.3 } }), person: async () => null, admins: async () => [], now: () => NOW });
  const before = await limits.admit('ada');
  expect(before.error).toBeFalsy();
  if (!before.error) before.release();
  priceUnpriced(db, (_provider, model) => listPrice('anthropic', model), (e) => limits.priced(e.userId, e.ts, e.costUsd));
  expect((await limits.admit('ada')).error).toBeTruthy();
});
