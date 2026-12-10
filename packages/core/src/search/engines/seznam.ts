/** Seznam, the Czech search engine, through its results page. */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, pageHead, withOperators } from './web-shared.ts';

export function parseSeznam(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('.Layout--left .f2c528')) {
    const a = el.querySelector('h3 a[href]');
    const url = unwrapUrl(a?.getAttribute('href'));
    if (!a || !url || seen.has(canonicalUrl(url))) continue;
    // Seznam's own boxes (maps, shopping, images) have no text block; SearXNG keeps only results that do.
    const text = el.querySelector('.c8774a, .e69e8d');
    if (!text) continue;
    seen.add(canonicalUrl(url));
    const title = clean(a.textContent, 200);
    if (title) results.push({ title, url, snippet: clean(text.textContent, 500) });
  }
  if (results.length === 0 && (document.querySelector('form[action*="verify"]') || /ověření|nejste robot|captcha/i.test(pageHead(document)))) {
    return { results, blocked: 'Seznam asked to verify the visitor' };
  }
  return { results };
}

export function seznam(endpoint = 'https://search.seznam.cz/'): Engine {
  return {
    id: 'seznam',
    name: 'Seznam',
    family: 'seznam',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      const q = withOperators(req);
      url.searchParams.set('q', q);
      url.searchParams.set('oq', q);
      url.searchParams.set('noredirect', '1');
      // A refused request is sent on to /verify: kept as a redirect so it can be told apart from a page of results.
      const got = await page(fetch, url.href, { headers: BROWSER_HEADERS, redirect: 'manual' }, signal);
      if (!('failed' in got) && got.status >= 300 && got.status < 400 && /\/verify/.test(got.headers.get('location') ?? '')) {
        return { outcome: 'blocked', reason: 'Seznam asked to verify the visitor' };
      }
      return finish('Seznam', got, parseSeznam);
    },
  };
}
