/** Mojeek's own independent index through its results page. */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, since, withOperators } from './web-shared.ts';

export function parseMojeek(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const li of document.querySelectorAll('ul.results-standard > li')) {
    const a = li.querySelector('h2 a') ?? li.querySelector('a.ob');
    const url = unwrapUrl((li.querySelector('a.ob') ?? a)?.getAttribute('href'));
    if (!a || !url || seen.has(canonicalUrl(url))) continue;
    seen.add(canonicalUrl(url));
    const title = clean(a.textContent, 200);
    if (title) results.push({ title, url, snippet: clean(li.querySelector('p.s')?.textContent, 500) });
  }
  // Mojeek answers addresses it distrusts with a proof-of-work page ("Captcha", altcha.js); it is not solved here.
  if (results.length === 0 && (/captcha/i.test(document.title ?? '') || document.querySelector('altcha-widget, script[src*="altcha"]'))) {
    return { results, blocked: 'Mojeek asked for a proof-of-work captcha' };
  }
  return { results };
}

export function mojeek(endpoint = 'https://www.mojeek.com/search'): Engine {
  return {
    id: 'mojeek',
    name: 'Mojeek',
    family: 'mojeek',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('q', withOperators(req));
      url.searchParams.set('safe', '0');
      if (req.freshness) url.searchParams.set('since', since(req.freshness).toISOString().slice(0, 10).replaceAll('-', ''));
      return finish('Mojeek', await page(fetch, url.href, { headers: BROWSER_HEADERS }, signal), parseMojeek);
    },
  };
}
