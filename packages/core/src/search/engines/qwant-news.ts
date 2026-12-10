/**
 * Qwant News through the JSON API its own pages use (US English edition): European-indexed news with the outlet and
 * the time. Qwant guards the API with DataDome; an error status, a captcha URL in the answer or HTTP 403 is a block.
 * The API has no date window for news, so dated results outside one are dropped here.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, isoDate } from '../text.ts';
import { newsEngine, readJson } from './news-shared.ts';

interface Body {
  status?: string;
  url?: string;
  data?: {
    error_code?: number;
    result?: { items?: { title?: string; url?: string; desc?: string; date?: number; press_name?: string; source?: string; domain?: string }[] };
  };
}

export function parseQwantNews(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  if (json.status !== 'success') {
    const code = json.data?.error_code;
    if (json.url) return { results: [], blocked: 'Qwant asked for a captcha' };
    if (code === 24) return { results: [], blocked: 'Qwant asked for a pause' };
    return { results: [], blocked: `Qwant refused the request (error ${code ?? 'unknown'})` };
  }
  const results = (json.data?.result?.items ?? []).flatMap((item): SearchResult[] => {
    if (!item.title || !item.url || !/^https?:\/\//.test(item.url)) return [];
    // Seconds for web results, milliseconds for news.
    const published = isoDate(item.date ? (item.date > 1e11 ? item.date / 1000 : item.date) : undefined);
    const outlet = item.press_name || item.source || '';
    return [
      {
        title: clean(item.title, 200),
        url: item.url,
        snippet: clean(item.desc, 500),
        ...(outlet ? { source: clean(outlet, 80) } : {}),
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function qwantNews(endpoint = 'https://api.qwant.com/v3/search/news'): Engine {
  return newsEngine({
    id: 'qwant-news',
    name: 'Qwant News',
    family: 'qwant',
    gapMs: 3_000,
    kind: 'web',
    filterFreshness: true,
    request(req) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ q: req.query, count: '10', locale: 'en_US', offset: '0', device: 'desktop', safesearch: '1' })) url.searchParams.set(k, v);
      return { url: url.href, init: { headers: { Accept: 'application/json, text/plain, */*', Origin: 'https://www.qwant.com', Referer: 'https://www.qwant.com/' } } };
    },
    parse: parseQwantNews,
  });
}
