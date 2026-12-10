/** 360 Search (so.com), the Chinese engine, through its results page. */
import { parseHTML } from 'linkedom';
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, pageHead, setCookies, withOperators } from './web-shared.ts';

const ADV_T = { day: 'd', week: 'w', month: 'm', year: 'y' } as const;

export function parse360(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('li.res-list')) {
    const a = el.querySelector('h3.res-title a');
    // The href is 360's redirect; data-mdurl carries the page itself.
    const url = unwrapUrl(a?.getAttribute('data-mdurl') || a?.getAttribute('href'));
    if (!a || !url || seen.has(canonicalUrl(url))) continue;
    seen.add(canonicalUrl(url));
    const title = clean(a.textContent, 200);
    const snippet = clean((el.querySelector('p.res-desc') ?? el.querySelector('.res-list-summary'))?.textContent, 500);
    if (title) results.push({ title, url, snippet, ...(/(^|\.)so\.com$/.test(new URL(url).hostname) ? { redirect: true } : {}) });
  }
  if (results.length === 0 && /验证码|captcha|访问异常|安全验证/i.test(pageHead(document))) return { results, blocked: '360 Search asked for a captcha' };
  return { results };
}

export function so360(endpoint = 'https://www.so.com/s'): Engine {
  return {
    id: '360search',
    name: '360 Search',
    family: '360search',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const url = new URL(endpoint);
      url.searchParams.set('pn', '1');
      url.searchParams.set('q', withOperators(req));
      if (req.freshness) url.searchParams.set('adv_t', ADV_T[req.freshness]);
      // The first answer is a redirect to the same page that sets a session cookie; the second carries it.
      let got = await page(fetch, url.href, { headers: BROWSER_HEADERS, redirect: 'manual' }, signal);
      if (!('failed' in got) && got.status >= 300 && got.status < 400) {
        const cookie = setCookies(got.headers);
        const to = new URL(got.headers.get('location') ?? url.href, url);
        if (to.hostname !== url.hostname || !cookie) return finish('360 Search', got, parse360);
        got = await page(fetch, to.href, { headers: { ...BROWSER_HEADERS, Cookie: cookie }, redirect: 'manual' }, signal);
      }
      return finish('360 Search', got, parse360);
    },
  };
}
