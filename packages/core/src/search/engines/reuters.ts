/**
 * Reuters through the article search its own site loads (JSON): the news agency's reports with the section and the
 * time, and a start date for freshness. Reuters sits behind DataDome, which answers unknown clients with HTTP 401 and
 * a captcha page; that is a block.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { FRESHNESS_DAYS, clean, isoDate } from '../text.ts';
import { newsEngine, readJson } from './news-shared.ts';

interface Body {
  statusCode?: number;
  result?: {
    articles?: { title?: string; web?: string; basic_headline?: string; canonical_url?: string; description?: string; display_time?: string; published_time?: string; kicker?: { name?: string } }[];
  };
}

export function parseReuters(body: string, origin = 'https://www.reuters.com'): Parsed {
  const json = readJson<Body>(body);
  const results = (json?.result?.articles ?? []).flatMap((a): SearchResult[] => {
    const title = a.title || a.web || a.basic_headline;
    if (!title || !a.canonical_url) return [];
    const url = a.canonical_url.startsWith('http') ? a.canonical_url : `${origin}${a.canonical_url}`;
    const published = isoDate(a.display_time ?? a.published_time);
    const section = a.kicker?.name ? `${clean(a.kicker.name, 60)}: ` : '';
    return [
      {
        title: clean(title, 200),
        url,
        snippet: clean(`${section}${a.description ?? ''}`, 500),
        source: 'Reuters',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function reuters(endpoint = 'https://www.reuters.com/pf/api/v3/content/fetch/articles-by-search-v2'): Engine {
  const origin = new URL(endpoint).origin;
  return newsEngine({
    id: 'reuters',
    name: 'Reuters',
    family: 'reuters',
    gapMs: 3_000,
    kind: 'web',
    request(req) {
      const args: Record<string, string | number> = { keyword: req.query, offset: 0, orderby: req.freshness === 'day' || req.freshness === 'week' ? 'display_date:desc' : 'relevance', size: 10, website: 'reuters' };
      if (req.freshness) args.start_date = new Date(Date.now() - FRESHNESS_DAYS[req.freshness] * 86_400_000).toISOString();
      const url = new URL(endpoint);
      url.searchParams.set('query', JSON.stringify(args));
      return { url: url.href, init: { headers: { Accept: 'application/json' } } };
    },
    parse: (body) => parseReuters(body, origin),
  });
}
