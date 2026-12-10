/** Mwmbl, the non-profit open-source index, through its public JSON API. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish } from './web-shared.ts';

interface Piece {
  value?: unknown;
}

const join = (parts: unknown): string => (Array.isArray(parts) ? parts.map((p: Piece) => (typeof p?.value === 'string' ? p.value : '')).join('') : '');

export function parseMwmbl(body: string): Parsed {
  const data: unknown = JSON.parse(body);
  if (!Array.isArray(data)) return { results: [] };
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of data as { url?: unknown; title?: unknown; extract?: unknown }[]) {
    const url = typeof item?.url === 'string' ? unwrapUrl(item.url) : null;
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean(join(item.title), 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet: clean(join(item.extract), 500) });
  }
  return { results };
}

/** Mwmbl has no domain filters or date ranges: the query goes as it is. */
export function mwmbl(endpoint = 'https://api.mwmbl.org/api/v1/search/'): Engine {
  return {
    id: 'mwmbl',
    name: 'Mwmbl',
    family: 'mwmbl',
    gapMs: 2_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('s', req.query);
      return finish('Mwmbl', await page(fetch, url.href, { headers: { ...BROWSER_HEADERS, Accept: 'application/json' } }, signal), parseMwmbl);
    },
  };
}
