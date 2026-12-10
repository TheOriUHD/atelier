/** What the science and reference engines (official, keyless APIs) have in common: one GET, the block statuses, dates. */
import type { Attempt, Fetcher, Freshness, SearchResult } from '../types.ts';
import { FRESHNESS_DAYS, clean, decodeEntities } from '../text.ts';
import { page } from './common.ts';

/** Who is asking: Nominatim and the Wikimedia APIs ask for a User-Agent that names the application. */
export const API_UA = 'Atelier (self-hosted assistant; https://atelierhq.dev)';

/**
 * One GET of an API: its body, or the attempt that explains why there is none. 403 and 429 are the API's limit (a
 * block, never worked around); other errors are errors.
 */
export async function apiGet(
  fetch: Fetcher,
  url: string,
  name: string,
  signal: AbortSignal,
  accept = 'application/json',
): Promise<{ body: string } | { failed: Attempt }> {
  const got = await page(fetch, url, { headers: { 'User-Agent': API_UA, Accept: accept } }, signal);
  if ('failed' in got) return got;
  if (got.status === 403 || got.status === 429)
    return { failed: { outcome: 'blocked', reason: `${name} answered HTTP ${got.status} (its rate limit)` } };
  if (got.status >= 400) return { failed: { outcome: 'error', reason: `${name} answered HTTP ${got.status}` } };
  return { body: got.body };
}

/** The attempt for a parsed page. */
export function outcome(parsed: { results: SearchResult[]; blocked?: string }): Attempt {
  if (parsed.blocked) return { outcome: 'blocked', reason: parsed.blocked };
  return parsed.results.length ? { outcome: 'ok', results: parsed.results } : { outcome: 'empty' };
}

export function json<T>(body: string): T | undefined {
  try {
    return JSON.parse(body) as T;
  } catch {
    return undefined;
  }
}

/** Plain text from an API's HTML or JATS fragment (`<i>`, `<jats:p>`, entities). */
export function plain(text: string | null | undefined, max: number): string {
  const flat = (text ?? '')
    .replace(/<\/?(?:a|i|b|em|strong|span|sup|sub|u|jats:italic|jats:bold|jats:sup|jats:sub)(?:\s[^>]*)?>/gi, '')
    .replace(/<[^>]+>/g, ' ');
  return clean(decodeEntities(flat).replace(/\s+([,.;:)])/g, '$1'), max);
}

/** The first day a freshness window reaches back to, as YYYY-MM-DD. */
export function sinceDay(freshness: Freshness | undefined, now = new Date()): string | undefined {
  if (!freshness) return undefined;
  return new Date(now.getTime() - FRESHNESS_DAYS[freshness] * 86_400_000).toISOString().slice(0, 10);
}

/** "A, B, C et al." */
export function authorLine(names: readonly (string | null | undefined)[], max = 3): string {
  const real = names.filter((n): n is string => !!n?.trim()).map((n) => clean(n, 60));
  if (!real.length) return '';
  return real.length > max ? `${real.slice(0, max).join(', ')} et al.` : real.join(', ');
}

/** A date from parts that may be partial ([2021], [2021, 2], [2021, 2, 26]): ISO, or undefined. */
export function isoFromParts(parts: readonly (number | string)[] | undefined): string | undefined {
  const [y, m = 1, d = 1] = (parts ?? []).map(Number);
  if (!y || !Number.isFinite(y)) return undefined;
  const date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

/**
 * The day a date text starts with ("2021/02/26 00:00", "1940-01-01T00:00:00Z", "2019-03-03 14:38:39", "2026"), as ISO
 * midnight UTC. Unlike `isoDate` it keeps dates before 1970 (old films, books) and never shifts a day by time zone.
 */
export function dayIso(text: string | null | undefined): string | undefined {
  const m = /^\s*(\d{4})(?:[-/](\d{1,2}))?(?:[-/](\d{1,2}))?/.exec(text ?? '');
  return m ? isoFromParts([m[1]!, m[2] ?? 1, m[3] ?? 1]) : undefined;
}

/** Snippet parts joined with ". ", leaving out empty ones: "Nature, 2021. A, B et al. The abstract…". */
export function joinParts(...parts: (string | null | undefined | false)[]): string {
  return parts
    .filter((p): p is string => !!p && !!p.trim())
    .map((p) => p.trim().replace(/\.$/, ''))
    .join('. ');
}

interface MediaWikiBody {
  query?: { search?: { title?: string; snippet?: string; timestamp?: string; ns?: number }[] };
  error?: { code?: string; info?: string };
}

/** A MediaWiki `list=search` answer (Wiktionary, Wikivoyage, Wikiquote): page titles and plain-text snippets. */
export function parseMediaWikiSearch(
  body: string,
  origin: string,
  source: string,
): { results: SearchResult[]; blocked?: string } {
  const data = json<MediaWikiBody>(body);
  if (data?.error?.code === 'ratelimited') return { results: [], blocked: `${source} asked for a pause` };
  const results = (data?.query?.search ?? []).flatMap((r) =>
    r.title
      ? [
          {
            title: clean(r.title, 200),
            url: `${origin}/wiki/${encodeURIComponent(r.title.replace(/ /g, '_')).replace(/%3A/gi, ':').replace(/%2F/gi, '/')}`,
            snippet: plain(r.snippet, 500),
            source,
          },
        ]
      : [],
  );
  return { results };
}

/** MediaWiki's search, one request: `list=search` on the given wiki. */
export async function mediaWikiSearch(
  endpoint: string,
  query: string,
  name: string,
  fetch: Fetcher,
  signal: AbortSignal,
  extra: Record<string, string> = {},
): Promise<{ body: string } | { failed: Attempt }> {
  const url = new URL(endpoint);
  for (const [k, v] of Object.entries({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: '8',
    format: 'json',
    ...extra,
  }))
    url.searchParams.set(k, v);
  return apiGet(fetch, url.href, name, signal);
}

/** The Wikimedia sites (Wikidata, Wiktionary, Wikivoyage, Wikiquote, Commons) are one backend: one family, one gap. */
export const WIKIMEDIA_FAMILY = 'wikimedia';
export const WIKIMEDIA_GAP_MS = 300;
