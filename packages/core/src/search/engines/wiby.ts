/** Wiby, the search engine for small, old-style personal pages, through its JSON endpoint. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, decodeEntities, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish } from './web-shared.ts';

export function parseWiby(body: string): Parsed {
  const data: unknown = JSON.parse(body);
  if (!Array.isArray(data)) return { results: [] };
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of data as Record<string, unknown>[]) {
    const url = typeof item?.URL === 'string' ? unwrapUrl(item.URL) : null;
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean(decodeEntities(String(item.Title ?? '')), 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet: clean(decodeEntities(String(item.Snippet ?? item.Description ?? '')), 500) });
  }
  return { results };
}

/** Wiby has no domain filters or date ranges: the query goes as it is. */
export function wiby(endpoint = 'https://wiby.me/json/'): Engine {
  return {
    id: 'wiby',
    name: 'Wiby',
    family: 'wiby',
    gapMs: 2_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('q', req.query);
      return finish('Wiby', await page(fetch, url.href, { headers: { ...BROWSER_HEADERS, Accept: 'application/json' } }, signal), parseWiby);
    },
  };
}
