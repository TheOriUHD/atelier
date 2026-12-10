/** Sogou, the Chinese search engine (Tencent), through its web results page. */
import { parseHTML } from 'linkedom';
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, pageHead, withOperators } from './web-shared.ts';

const S_FROM = { day: 'inttime_day', week: 'inttime_week', month: 'inttime_month', year: 'inttime_year' } as const;

export function parseSogou(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('div.vrwrap, div.rb')) {
    if (el.querySelector('.special-wrap')) continue;
    const a = el.querySelector('h3.pt a, h3.vr-title a, h3 a');
    const href = a?.getAttribute('href') ?? '';
    // A `/link?url=` href is Sogou's redirect; the page itself is in a data-url attribute of the result.
    const direct = href.startsWith('/link?url=') ? el.querySelector('[data-url]')?.getAttribute('data-url') : href;
    const url = unwrapUrl(direct || href, 'https://www.sogou.com/');
    if (!a || !url || seen.has(canonicalUrl(url))) continue;
    const title = clean(a.textContent, 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    const snippet = clean((el.querySelector('div.ft, .attribute-centent, .space-txt, .str_info, p.str-text-info') ?? null)?.textContent, 500);
    results.push({ title, url, snippet, ...(/(^|\.)sogou\.com$/.test(new URL(url).hostname) ? { redirect: true } : {}) });
  }
  if (results.length === 0 && (document.querySelector('form[action*="antispider"], #seccodeForm') || /antispider|验证码|异常访问/i.test(pageHead(document)))) {
    return { results, blocked: 'Sogou asked for a captcha' };
  }
  return { results };
}

export function sogou(endpoint = 'https://www.sogou.com/web'): Engine {
  return {
    id: 'sogou',
    name: 'Sogou',
    family: 'sogou',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const url = new URL(endpoint);
      url.searchParams.set('query', withOperators(req));
      url.searchParams.set('page', '1');
      if (req.freshness) {
        url.searchParams.set('s_from', S_FROM[req.freshness]);
        url.searchParams.set('tsn', '1');
      }
      // A refused request is redirected to /antispider or /captcha: kept as a redirect to be recognised.
      const got = await page(fetch, url.href, { headers: BROWSER_HEADERS, redirect: 'manual' }, signal);
      if (!('failed' in got) && got.status >= 300 && got.status < 400 && /antispider|captcha/i.test(got.headers.get('location') ?? '')) {
        return { outcome: 'blocked', reason: 'Sogou asked for a captcha' };
      }
      return finish('Sogou', got, parseSogou);
    },
  };
}
