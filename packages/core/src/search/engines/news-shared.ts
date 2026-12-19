/**
 * What the news and community engines share: reading refusals (status codes and challenge pages) as `blocked`,
 * relative dates ("3 hours ago"), markup and Markdown to plain text, and a freshness filter for engines that can't
 * be asked for a window themselves.
 */
import type { Attempt, Engine, Fetcher, Freshness, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { FRESHNESS_DAYS, aboutQuery, clean, decodeEntities, isoDate } from '../text.ts';
import { BROWSER_HEADERS, limited, page } from './common.ts';

export const API_HEADERS = { 'User-Agent': 'Atelier (self-hosted assistant)', Accept: 'application/json' };

/** JSON or null: a block page in place of the JSON is common, and is read separately. */
export function readJson<T>(body: string): T | null {
  try {
    return JSON.parse(body) as T;
  } catch {
    return null;
  }
}

/** HTML to one line of text: tags go, entities are decoded. */
export function stripTags(html: string | null | undefined, max = 500): string {
  return clean(decodeEntities((html ?? '').replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, '')), max);
}

/** Markdown to one line of text: links keep their words, images and markup go. */
export function plainMarkdown(md: string | null | undefined, max = 500): string {
  const text = (md ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]+/g, '');
  return clean(decodeEntities(text), max);
}

/** The pages that stand in for results when a site refuses: Cloudflare, DataDome, Anubis, Reddit's own, Google's. */
const CHALLENGES: [RegExp, string][] = [
  [/<title>\s*(Attention Required!|Just a moment\.\.\.)/i, 'a Cloudflare challenge'],
  [/captcha-delivery\.com/i, 'a DataDome challenge'],
  [/id="anubis_challenge"|Making sure you(?:'|&#39;)re not a bot/i, 'an Anubis proof-of-work challenge'],
  [/blocked by network security/i, 'a network-security block'],
  [/anomalyDetectionBlock|anomaly-modal/i, 'an anomaly challenge'],
  [/<form[^>]+action="https:\/\/consent\.(youtube|google)\.com/i, 'a cookie-consent wall'],
  [/\/sorry\/index|unusual traffic from your computer network/i, 'an unusual-traffic page'],
];

/** Which challenge a page is, or null when it isn't one. */
export function challenge(body: string): string | null {
  const head = body.length > 200_000 ? body.slice(0, 200_000) : body;
  for (const [pattern, what] of CHALLENGES) if (pattern.test(head)) return what;
  return null;
}

const UNIT_MS: Record<string, number> = { second: 1_000, minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000, month: 2_592_000_000, year: 31_536_000_000 };
const SHORT: Record<string, string> = { s: 'second', sec: 'second', m: 'minute', min: 'minute', mins: 'minute', h: 'hour', hr: 'hour', hrs: 'hour', d: 'day', w: 'week', mo: 'month', y: 'year', yr: 'year' };

/** "17 hours ago", "2 years ago", "5h", "yesterday", or an absolute date: as ISO, or undefined. */
export function agoDate(text: string | null | undefined, now = Date.now()): string | undefined {
  const t = clean(text, 80).toLowerCase();
  if (!t) return undefined;
  if (/^(just now|now)$/.test(t)) return new Date(now).toISOString();
  if (t === 'yesterday') return new Date(now - UNIT_MS.day!).toISOString();
  const long = /(\d+|an?|one)\s*(second|minute|hour|day|week|month|year)s?\b/.exec(t);
  const short = long ? null : /(?:^|\s)(\d+)\s*(s|sec|m|min|mins|h|hr|hrs|d|w|mo|y|yr)\b(?=\s+ago|$)/.exec(t);
  const found = long ?? short;
  if (found) {
    const n = /^\d+$/.test(found[1]!) ? Number(found[1]) : 1;
    const unit = long ? found[2]! : SHORT[found[2]!]!;
    return new Date(now - n * UNIT_MS[unit]!).toISOString();
  }
  // A date without a time or zone ("Nov 20, 2026") is that day in UTC, not in the local zone of whoever reads it.
  if (!/\d:\d|z$|[+-]\d\d:?\d\d$|gmt|utc/.test(t)) return isoDate(`${t} UTC`) ?? isoDate(t);
  return isoDate(t);
}

/** When a freshness window starts. */
export function windowStart(freshness: Freshness, now = Date.now()): Date {
  return new Date(now - FRESHNESS_DAYS[freshness] * 86_400_000);
}

/** Results inside the window; those without a date stay (the service decides about them). */
export function within(results: SearchResult[], freshness: Freshness | undefined, now = Date.now()): SearchResult[] {
  if (!freshness) return results;
  const from = windowStart(freshness, now).getTime();
  return results.filter((r) => !r.published || Date.parse(r.published) >= from);
}

export interface NewsSpec {
  id: string;
  name: string;
  family: string;
  gapMs: number;
  kind: 'api' | 'web';
  /** The request for one query, or null when the engine can't take it (too short, say). */
  request(req: SearchRequest): { url: string; init?: RequestInit } | null;
  /** The page's results; the request is there for parsers that need it (a window to apply, say). */
  parse(body: string, req: SearchRequest): Parsed;
  /** The engine can't be asked for a window: drop dated results outside it. */
  filterFreshness?: boolean;
  /** Share of the query's words a result must carry (aboutQuery); 0 (the default) keeps what the engine ranked. */
  share?: number;
  /** Most results to keep. */
  max?: number;
}

/** A refusal: the HTTP status says so, or the page is a challenge in place of results. */
export function refusal(name: string, status: number, body: string): Attempt | null {
  // A keyless endpoint that answers 401 isn't asking for a login: it is a bot wall (Reuters' DataDome does this).
  if (limited(status) || status === 401 || status === 402) {
    const what = challenge(body);
    return { outcome: 'blocked', reason: what ? `${name} answered with ${what} (HTTP ${status})` : `${name} answered HTTP ${status}` };
  }
  return null;
}

/** One engine from a spec: fetch, read refusals as `blocked`, parse, keep what is about the query and the window. */
export function newsEngine(spec: NewsSpec): Engine {
  return {
    id: spec.id,
    name: spec.name,
    family: spec.family,
    gapMs: spec.gapMs,
    kind: spec.kind,
    async search(req: SearchRequest, fetch: Fetcher, signal: AbortSignal): Promise<Attempt> {
      const built = spec.request(req);
      if (!built) return { outcome: 'empty' };
      const base = spec.kind === 'web' ? { ...BROWSER_HEADERS, Accept: 'text/html,application/xhtml+xml' } : API_HEADERS;
      const headers = { ...base, ...((built.init?.headers as Record<string, string> | undefined) ?? {}) };
      const got = await page(fetch, built.url, { ...built.init, headers }, signal);
      if ('failed' in got) return got.failed;
      const refused = refusal(spec.name, got.status, got.body);
      if (refused) return refused;
      if (got.status >= 400) return { outcome: 'error', reason: `${spec.name} answered HTTP ${got.status}` };
      const parsed = spec.parse(got.body, req);
      if (parsed.blocked) return { outcome: 'blocked', reason: parsed.blocked };
      let results = spec.filterFreshness ? within(parsed.results, req.freshness) : parsed.results;
      if (spec.share) results = results.filter((r) => aboutQuery(req.query, r, spec.share));
      if (spec.max) results = results.slice(0, spec.max);
      if (results.length) return { outcome: 'ok', results };
      // Nothing usable: a challenge served with HTTP 200 is a block, not an honest "no results".
      const what = challenge(got.body);
      return what ? { outcome: 'blocked', reason: `${spec.name} answered with ${what}` } : { outcome: 'empty' };
    },
  };
}

/** For parsers: a block found in the page when it had no results. */
export function blockedIfChallenge(name: string, results: SearchResult[], body: string): Parsed {
  if (results.length) return { results };
  const what = challenge(body);
  return what ? { results, blocked: `${name} answered with ${what}` } : { results };
}
