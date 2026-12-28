/**
 * Costs for usage that was recorded while its model had no price here: a model newer than this version's price list, or
 * one whose price the person entered later. A cost that is already there stays, also when prices change: it is what the
 * request cost then.
 */
import type { Price } from '@atelier/protocol';
import { costOf } from '../providers/prices.ts';
import type { Db } from '../store/db.ts';

/** Images, videos and sounds are priced by their own services. */
const UNPRICED = 'cost_usd IS NULL AND images = 0 AND videos = 0 AND audios = 0';

export interface NewlyPriced {
  userId: string | null;
  ts: number;
  costUsd: number;
}

/** Returns how many requests got a cost. */
export function priceUnpriced(db: Db, price: (providerId: string, modelId: string) => Price | null, priced: (event: NewlyPriced) => void = () => {}): number {
  const sql = db.$client;
  const models = sql.prepare(`SELECT DISTINCT provider_id AS providerId, model_id AS modelId FROM usage_events WHERE ${UNPRICED}`).all() as { providerId: string; modelId: string }[];
  const done: NewlyPriced[] = [];
  const update = sql.prepare('UPDATE usage_events SET cost_usd = ? WHERE id = ?');
  sql.exec('BEGIN');
  try {
    for (const { providerId, modelId } of models) {
      const at = price(providerId, modelId);
      if (!at) continue;
      // Request by request: a long one can cost more per token than a short one.
      const rows = sql
        .prepare(`SELECT id, user_id AS userId, ts, input, output, cache_read AS cacheRead, cache_write AS cacheWrite FROM usage_events WHERE provider_id = ? AND model_id = ? AND ${UNPRICED}`)
        .all(providerId, modelId) as { id: string; userId: string | null; ts: number; input: number; output: number; cacheRead: number; cacheWrite: number }[];
      for (const row of rows) {
        const costUsd = costOf(at, row);
        update.run(costUsd, row.id);
        done.push({ userId: row.userId, ts: row.ts, costUsd });
      }
    }
    sql.exec('COMMIT');
  } catch (e) {
    sql.exec('ROLLBACK');
    throw e;
  }
  for (const event of done) priced(event);
  return done.length;
}
