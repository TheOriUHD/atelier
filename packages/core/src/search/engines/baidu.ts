/** Baidu, China's largest search engine, through the JSON form of its results page (`tn=json`). */
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { FRESHNESS_DAYS, canonicalUrl, clean, decodeEntities, isoDate, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, withOperators } from './web-shared.ts';

const strip = (html: unknown) => (typeof html === 'string' ? decodeEntities(html.replace(/<[^>]*>/g, '')) : '');

export function parseBaidu(body: string): Parsed {
  let data: { antiFlag?: number; message?: string; feed?: { entry?: Record<string, unknown>[] } };
  try {
    data = JSON.parse(body);
  } catch {
    return /captcha|安全验证|wappass/i.test(body.slice(0, 4000)) ? { results: [], blocked: 'Baidu asked for a captcha' } : { results: [] };
  }
  if (data.antiFlag === 1) return { results: [], blocked: `Baidu refused the request${data.message ? ` (${clean(data.message, 80)})` : ''}` };
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const entry of data.feed?.entry ?? []) {
    const url = typeof entry.url === 'string' ? unwrapUrl(entry.url) : null;
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean(strip(entry.title), 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    const published = typeof entry.time === 'number' ? isoDate(entry.time) : undefined;
    results.push({ title, url, snippet: clean(strip(entry.abs), 500), ...(published ? { published } : {}) });
  }
  return { results };
}

export function baidu(endpoint = 'https://www.baidu.com/s'): Engine {
  return {
    id: 'baidu',
    name: 'Baidu',
    family: 'baidu',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ wd: withOperators(req), rn: '10', pn: '0', tn: 'json' })) url.searchParams.set(k, v);
      if (req.freshness) {
        const now = Math.floor(Date.now() / 1000);
        url.searchParams.set('gpc', `stf=${now - FRESHNESS_DAYS[req.freshness] * 86_400},${now}|stftype=1`);
      }
      // A refused request is redirected to Baidu's captcha (wappass / seccaptcha): kept as a redirect to be recognised.
      const got = await page(fetch, url.href, { headers: BROWSER_HEADERS, redirect: 'manual' }, signal);
      if (!('failed' in got) && got.status >= 300 && got.status < 400 && /captcha|wappass/i.test(got.headers.get('location') ?? '')) {
        return { outcome: 'blocked', reason: 'Baidu asked for a captcha' };
      }
      return finish('Baidu', got, parseBaidu);
    },
  };
}
