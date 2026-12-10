/** Naver, Korea's largest search engine, through its web results page. */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, pageHead, withOperators } from './web-shared.ts';

const NSO = { day: '1d', week: '1w', month: '1m', year: '1y' } as const;

export function parseNaver(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('div.fds-web-normal-doc-root')) {
    const link = [...el.querySelectorAll('a[href^="http"]')].find((a) => !/keep\.naver\.com/.test(a.getAttribute('href') ?? ''));
    const url = unwrapUrl(link?.getAttribute('href'));
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean(el.querySelector('.sds-comps-text-type-headline1')?.textContent, 200);
    const snippet = clean(el.querySelector('.sds-comps-text-type-body1')?.textContent, 500);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet });
  }
  if (results.length === 0 && /captcha|비정상적인|자동입력 방지/i.test(pageHead(document))) return { results, blocked: 'Naver asked for a captcha' };
  return { results };
}

export function naver(endpoint = 'https://search.naver.com/search.naver'): Engine {
  return {
    id: 'naver',
    name: 'Naver',
    family: 'naver',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('query', withOperators(req));
      url.searchParams.set('where', 'web');
      url.searchParams.set('start', '1');
      if (req.freshness) url.searchParams.set('nso', `p:${NSO[req.freshness]}`);
      return finish('Naver', await page(fetch, url.href, { headers: BROWSER_HEADERS }, signal), parseNaver);
    },
  };
}
