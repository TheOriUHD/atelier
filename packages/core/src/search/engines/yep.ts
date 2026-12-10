/** Yep (Ahrefs' own index) through the JSON API its page uses. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, decodeEntities, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { challengeText, finish, withOperators } from './web-shared.ts';

const strip = (html: unknown) => (typeof html === 'string' ? decodeEntities(html.replace(/<[^>]*>/g, '')) : '');

export function parseYep(body: string): Parsed {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    // Cloudflare's "Attention Required" page, in place of JSON.
    return challengeText(body.slice(0, 4000)) ? { results: [], blocked: 'Yep asked for a challenge' } : { results: [] };
  }
  const block = Array.isArray(data) ? (data[1] as { results?: unknown }) : null;
  const items = Array.isArray(block?.results) ? (block.results as Record<string, unknown>[]) : [];
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (item.type && item.type !== 'Organic') continue;
    const url = typeof item.url === 'string' ? unwrapUrl(item.url) : null;
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean(strip(item.title), 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet: clean(strip(item.snippet), 500) });
  }
  return { results };
}

export function yep(endpoint = 'https://api.yep.com/search'): Engine {
  return {
    id: 'yep',
    name: 'Yep',
    family: 'yep',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('query', withOperators(req));
      url.searchParams.set('safeSearch', 'off');
      url.searchParams.set('limit', '20');
      url.searchParams.set('hl', 'en');
      const headers = { ...BROWSER_HEADERS, Accept: 'application/json', Referer: 'https://yep.com/', Origin: 'https://yep.com', 'x-csrf-protection': '1' };
      return finish('Yep', await page(fetch, url.href, { headers }, signal), parseYep);
    },
  };
}
