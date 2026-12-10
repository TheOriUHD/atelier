/** Yandex's own index through its site-search results page (the frame Yandex serves for embedded site search). */
import { parseHTML } from 'linkedom';
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, isoDate, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, pageHead, since, withOperators } from './web-shared.ts';

export function parseYandex(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('li.b-serp-item, li.serp-item')) {
    const a = el.querySelector('a.b-serp-item__title-link');
    const url = unwrapUrl(a?.getAttribute('href'));
    if (!a || !url || seen.has(canonicalUrl(url))) continue;
    seen.add(canonicalUrl(url));
    const title = clean(a.textContent, 200);
    const snippet = clean(el.querySelector('.b-serp-item__text')?.textContent, 500);
    const mtime = Number(el.querySelector('[data-mtime]')?.getAttribute('data-mtime'));
    const published = Number.isFinite(mtime) && mtime > 0 ? isoDate(mtime) : undefined;
    if (title) results.push({ title, url, snippet, ...(published ? { published } : {}) });
  }
  if (results.length === 0 && (document.querySelector('form[action*="checkcaptcha"], .CheckboxCaptcha, .AdvancedCaptcha') || /showcaptcha|smartcaptcha|are you not a robot/i.test(pageHead(document)))) {
    return { results, blocked: 'Yandex asked for a captcha' };
  }
  return { results };
}

export function yandex(endpoint = 'https://yandex.com/search/site/'): Engine {
  return {
    id: 'yandex',
    name: 'Yandex',
    family: 'yandex',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const url = new URL(endpoint);
      url.searchParams.set('text', withOperators(req));
      url.searchParams.set('lang', 'en');
      if (req.freshness) {
        const from = since(req.freshness);
        const to = new Date();
        url.searchParams.set('within', '777');
        url.searchParams.set('from_day', String(from.getDate()));
        url.searchParams.set('from_month', String(from.getMonth() + 1));
        url.searchParams.set('from_year', String(from.getFullYear()));
        url.searchParams.set('to_day', String(to.getDate()));
        url.searchParams.set('to_month', String(to.getMonth() + 1));
        url.searchParams.set('to_year', String(to.getFullYear()));
      }
      for (const [k, v] of Object.entries({ tmpl_version: 'releases', web: '1', frame: '1', searchid: '3131712' })) url.searchParams.set(k, v);
      const got = await page(fetch, url.href, { headers: BROWSER_HEADERS }, signal);
      if (!('failed' in got) && got.headers.get('x-yandex-captcha') === 'captcha') return { outcome: 'blocked', reason: 'Yandex asked for a captcha' };
      return finish('Yandex', got, parseYandex);
    },
  };
}
