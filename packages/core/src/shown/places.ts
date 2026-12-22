/**
 * Places for the map card: where a place is (OpenStreetMap's Nominatim, one request a second at most, as its usage
 * policy asks) and the map's squares (OpenStreetMap's tiles, fetched only when a window shows them and kept for a week).
 */
import { API_UA, apiGet, json } from '../search/engines/science-shared.ts';
import { Limiter, systemClock, type Clock } from '../search/limiter.ts';
import { readCapped } from '../tools/web-fetch.ts';
import type { Fetcher } from '../search/types.ts';

export interface Spot {
  lat: number;
  lon: number;
  /** The whole address, as OpenStreetMap writes it. */
  label: string;
  name: string;
}

const WEEK_MS = 7 * 86_400_000;
const MAX_TILES = 600;
const MAX_TILE_BYTES = 512 * 1024;

export class MapService {
  private readonly limiter: Limiter;
  private readonly spots = new Map<string, Spot | null>();
  private readonly tiles = new Map<string, { at: number; data: Promise<string> }>();

  constructor(
    private readonly fetch: Fetcher,
    private readonly clock: Clock = systemClock,
  ) {
    this.limiter = new Limiter(clock, 4);
  }

  /** Where the first of `queries` that OpenStreetMap knows is; null when it knows none. Throws when it can't be asked. */
  async find(queries: readonly string[], signal: AbortSignal): Promise<Spot | null> {
    for (const query of queries) {
      const key = query.trim().toLowerCase();
      if (!key) continue;
      let spot = this.spots.get(key);
      if (spot === undefined) {
        spot = await this.limiter.run('nominatim', 1_100, signal, () => this.ask(query, signal));
        if (this.spots.size > 2_000) this.spots.clear();
        this.spots.set(key, spot);
      }
      if (spot) return spot;
    }
    return null;
  }

  private async ask(query: string, signal: AbortSignal): Promise<Spot | null> {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    for (const [k, v] of Object.entries({ q: query, format: 'jsonv2', limit: '1', 'accept-language': 'en' })) url.searchParams.set(k, v);
    const got = await apiGet(this.fetch, url.href, 'OpenStreetMap', signal);
    if ('failed' in got) throw new Error(got.failed.outcome === 'offline' ? "OpenStreetMap can't be reached from this computer." : 'reason' in got.failed ? got.failed.reason : 'OpenStreetMap did not answer.');
    const [first] = json<{ lat?: string; lon?: string; name?: string; display_name?: string }[]>(got.body) ?? [];
    const lat = Number(first?.lat);
    const lon = Number(first?.lon);
    if (!first?.display_name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon, label: first.display_name, name: first.name || first.display_name.split(',')[0]! };
  }

  /** One square of the map, as base64 PNG. */
  tile(z: number, x: number, y: number): Promise<string> {
    if (x >= 2 ** z || y >= 2 ** z) return Promise.reject(new Error('There is no such map square.'));
    const key = `${z}/${x}/${y}`;
    const kept = this.tiles.get(key);
    if (kept && this.clock.now() - kept.at < WEEK_MS) return kept.data;
    const data = this.load(key);
    this.tiles.delete(key);
    this.tiles.set(key, { at: this.clock.now(), data });
    // One that failed is asked for again next time.
    data.catch(() => this.tiles.get(key)?.data === data && this.tiles.delete(key));
    if (this.tiles.size > MAX_TILES) this.tiles.delete(this.tiles.keys().next().value!);
    return data;
  }

  private load(key: string): Promise<string> {
    const signal = AbortSignal.timeout(20_000);
    return this.limiter.run('osm-tiles', 0, signal, async () => {
      const res = await this.fetch(`https://tile.openstreetmap.org/${key}.png`, { headers: { 'User-Agent': API_UA, Accept: 'image/png' }, signal });
      if (!res.ok) throw new Error(`The map answered HTTP ${res.status}.`);
      const bytes = await readCapped(res, MAX_TILE_BYTES);
      // A PNG by its first bytes: nothing else is passed on as one.
      if (!bytes || bytes[0] !== 0x89 || bytes[1] !== 0x50) throw new Error('The map sent something that is no picture.');
      return Buffer.from(bytes).toString('base64');
    });
  }
}
