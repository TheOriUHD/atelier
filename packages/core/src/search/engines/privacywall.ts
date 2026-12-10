/** PrivacyWall's web results page. */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, withOperators } from './web-shared.ts';

export function parsePrivacyWall(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('#pw-results-main > div.result-card')) {
    const url = unwrapUrl(el.querySelector('a.result-url-anchor')?.getAttribute('href'));
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean(el.querySelector('.result_title')?.textContent, 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet: clean(el.querySelector('.result-description')?.textContent, 500) });
  }
  // A distrusted request gets a JavaScript check ("Just a moment", "We couldn't continue on this device").
  if (results.length === 0 && !document.querySelector('#pw-results-main') && /just a moment|couldn.t continue|requires javascript/i.test(document.querySelector('body')?.textContent ?? '')) {
    return { results, blocked: 'PrivacyWall asked for a JavaScript check' };
  }
  return { results };
}

export function privacyWall(endpoint = 'https://www.privacywall.org/search/secure/'): Engine {
  return {
    id: 'privacywall',
    name: 'PrivacyWall',
    family: 'privacywall',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('q', withOperators(req));
      url.searchParams.set('safesearch', 'off');
      url.searchParams.set('cc', 'US');
      if (req.freshness) url.searchParams.set('time', req.freshness);
      return finish('PrivacyWall', await page(fetch, url.href, { headers: { ...BROWSER_HEADERS, Referer: 'https://www.privacywall.org/' } }, signal), parsePrivacyWall);
    },
  };
}
