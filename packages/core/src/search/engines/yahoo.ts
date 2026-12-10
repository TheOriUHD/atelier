/** Yahoo (Bing's index, Yahoo's ranking and pages) through its results page. */
import { parseHTML } from 'linkedom';
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { challengeText, finish, mergeCookies, pageHead, setCookies, withOperators } from './web-shared.ts';

/** Yahoo filters by day, week and month; a year is left to the ranking. */
const BTF = { day: 'd', week: 'w', month: 'm' } as const;
/** Search preferences, as Yahoo's own settings page stores them: English, safe search off, ten results. */
const SB = 'sB=v=1&vm=p&fl=1&vl=lang_en&pn=10&rw=new&userset=1';
const HOPS = 2;

/** The page behind Yahoo's redirect link: `…/RU=<encoded url>/RK=…/RS=…`. */
export function yahooTarget(href: string): string {
  const ru = href.indexOf('/RU=');
  if (ru < 0) return href;
  const start = href.indexOf('http', ru);
  const ends = ['/RK=', '/RS='].map((e) => href.indexOf(e, start)).filter((i) => i > 0);
  if (start < 0 || ends.length === 0) return href;
  try {
    return decodeURIComponent(href.slice(start, Math.min(...ends)));
  } catch {
    return href;
  }
}

export function parseYahoo(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('div.algo-sr, div.algo')) {
    const a = el.querySelector('.compTitle a[href]');
    const href = a?.getAttribute('href');
    const url = href ? unwrapUrl(yahooTarget(href)) : null;
    if (!a || !url || seen.has(canonicalUrl(url)) || /(^|\.)yahoo\.com$/.test(new URL(url).hostname)) continue;
    const title = clean(el.querySelector('h3 a')?.getAttribute('aria-label') || (el.querySelector('a h3, h3') ?? a).textContent, 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet: clean(el.querySelector('.compText')?.textContent, 500) });
  }
  if (results.length === 0 && challengeText(pageHead(document))) return { results, blocked: 'Yahoo asked for a challenge' };
  return { results };
}

export function yahoo(endpoint = 'https://search.yahoo.com/search'): Engine {
  return {
    id: 'yahoo',
    name: 'Yahoo',
    family: 'yahoo',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      let url = new URL(endpoint);
      url.searchParams.set('p', withOperators(req));
      url.searchParams.set('iscqry', '');
      if (req.freshness && req.freshness !== 'year') url.searchParams.set('btf', BTF[req.freshness]);
      let cookie = SB;
      let got = await page(fetch, url.href, { headers: { ...BROWSER_HEADERS, Cookie: cookie }, redirect: 'manual' }, signal);
      // Yahoo hands a new visitor its YBV cookie on a redirect and wants it back on the next request (its bot check).
      for (let hop = 0; hop < HOPS && !('failed' in got) && [301, 302, 303, 307].includes(got.status); hop++) {
        const to = new URL(got.headers.get('location') ?? '', url);
        if (!/(^|\.)yahoo\.com$/.test(to.hostname)) break;
        cookie = mergeCookies(cookie, setCookies(got.headers));
        url = to;
        got = await page(fetch, url.href, { headers: { ...BROWSER_HEADERS, Cookie: cookie }, redirect: 'manual' }, signal);
      }
      // A refused address gets HTTP 500 with a fresh YBV cookie, every time: that is a refusal, not an outage.
      if (!('failed' in got) && got.status >= 500 && /YBV=/.test(setCookies(got.headers))) return { outcome: 'blocked', reason: `Yahoo answered HTTP ${got.status} to its bot check` };
      return finish('Yahoo', got, parseYahoo);
    },
  };
}
