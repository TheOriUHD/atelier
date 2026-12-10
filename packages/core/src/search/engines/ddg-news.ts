/**
 * DuckDuckGo News: the JSON its own news tab loads (stories from Bing's news index, with outlet and time). It needs
 * the per-query token DuckDuckGo puts in its results page, so a search is two requests on the DuckDuckGo backend
 * (same family as the HTML and Lite pages). A token page that is a challenge (HTTP 202, the anomaly check) is a block:
 * the token in it is not used.
 */
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean, isoDate, operators } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { challenge, readJson, refusal, stripTags } from './news-shared.ts';

const DF = { day: 'd', week: 'w', month: 'm', year: 'y' } as const;

/** The per-query token from a results page, or why there is none. */
export function parseDdgToken(html: string): { vqd?: string; blocked?: string } {
  const what = challenge(html);
  if (what) return { blocked: `DuckDuckGo answered with ${what}` };
  const vqd = /vqd=["']?([\d-]+)["']?/.exec(html)?.[1];
  return vqd ? { vqd } : {};
}

interface Body {
  results?: { title?: string; url?: string; excerpt?: string; source?: string; date?: number }[];
}

export function parseDdgNews(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [], ...(challenge(body) ? { blocked: 'DuckDuckGo News answered with a challenge' } : {}) };
  const results = (json.results ?? []).flatMap((item): SearchResult[] => {
    if (!item.title || !item.url || !/^https?:\/\//.test(item.url)) return [];
    const published = isoDate(item.date);
    return [
      {
        title: clean(stripTags(item.title, 200), 200),
        url: item.url,
        snippet: stripTags(item.excerpt, 500),
        ...(item.source ? { source: clean(item.source, 80) } : {}),
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function ddgNews(endpoint = 'https://duckduckgo.com'): Engine {
  const base = endpoint.replace(/\/+$/, '');
  return {
    id: 'ddg-news',
    name: 'DuckDuckGo News',
    family: 'duckduckgo',
    gapMs: 2_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const q = [req.query, operators(req.allowed, req.blocked)].filter(Boolean).join(' ');
      const home = new URL(`${base}/`);
      home.searchParams.set('q', q);
      home.searchParams.set('iar', 'news');
      const first = await page(fetch, home.href, { headers: { ...BROWSER_HEADERS, Accept: 'text/html,application/xhtml+xml' } }, signal);
      if ('failed' in first) return first.failed;
      const refusedHome = refusal('DuckDuckGo', first.status, first.body);
      if (refusedHome) return refusedHome;
      if (first.status >= 400) return { outcome: 'error', reason: `DuckDuckGo answered HTTP ${first.status}` };
      const token = parseDdgToken(first.body);
      if (token.blocked) return { outcome: 'blocked', reason: token.blocked };
      if (!token.vqd) return { outcome: 'error', reason: 'DuckDuckGo sent no search token' };

      const url = new URL(`${base}/news.js`);
      for (const [k, v] of Object.entries({ o: 'json', q, l: 'us-en', vqd: token.vqd, noamp: '1', p: '-1' })) url.searchParams.set(k, v);
      if (req.freshness) url.searchParams.set('df', DF[req.freshness]);
      const got = await page(fetch, url.href, { headers: { ...BROWSER_HEADERS, Accept: 'application/json', Referer: `${base}/` } }, signal);
      if ('failed' in got) return got.failed;
      const refused = refusal('DuckDuckGo News', got.status, got.body);
      if (refused) return refused;
      if (got.status >= 400) return { outcome: 'error', reason: `DuckDuckGo News answered HTTP ${got.status}` };
      const parsed = parseDdgNews(got.body);
      if (parsed.blocked) return { outcome: 'blocked', reason: parsed.blocked };
      const results = parsed.results.slice(0, 12);
      return results.length ? { outcome: 'ok', results } : { outcome: 'empty' };
    },
  };
}
