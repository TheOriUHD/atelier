/** search.my.site, the open-source index of personal and independent websites, through its results page. */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish } from './web-shared.ts';

export function parseSearchMySite(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('div.search-result')) {
    const a = el.querySelector('a.result-link') ?? el.querySelector('a.result-title');
    const url = unwrapUrl(a?.getAttribute('href'));
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean((el.querySelector('.result-title-txt') ?? el.querySelector('a.result-title'))?.textContent, 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet: clean(el.querySelector('#result-hightlight, .sms-p1')?.textContent, 500) });
  }
  return { results };
}

/** One allowed domain goes as the site's own `domain` filter; it reads no operators and has no date ranges. */
export function searchMySite(endpoint = 'https://searchmysite.net/search/'): Engine {
  return {
    id: 'searchmysite',
    name: 'search.my.site',
    family: 'searchmysite',
    gapMs: 2_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('q', req.query);
      if (req.allowed.length === 1) url.searchParams.set('domain', req.allowed[0]!.replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
      return finish('search.my.site', await page(fetch, url.href, { headers: BROWSER_HEADERS }, signal), parseSearchMySite);
    },
  };
}
