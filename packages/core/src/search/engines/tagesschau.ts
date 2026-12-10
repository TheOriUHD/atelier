/**
 * Tagesschau (ARD) through its public JSON search: German public-broadcast news with the date and the first sentence.
 * Stories link to tagesschau.de; video items carry only stream files and are left out.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, isoDate } from '../text.ts';
import { newsEngine, readJson } from './news-shared.ts';

interface Body {
  searchResults?: { type?: string; title?: string; date?: string; topline?: string; firstSentence?: string; detailsweb?: string; shareURL?: string }[];
}

export function parseTagesschau(body: string): Parsed {
  const json = readJson<Body>(body);
  const results = (json?.searchResults ?? []).flatMap((item): SearchResult[] => {
    if (item.type !== 'story' && item.type !== 'webview') return [];
    const url = item.detailsweb || item.shareURL;
    if (!item.title || !url || !/^https?:\/\//.test(url)) return [];
    const published = isoDate(item.date);
    return [
      {
        title: clean(item.title, 200),
        url,
        snippet: clean([item.topline, item.firstSentence].filter(Boolean).join(': '), 500),
        source: 'tagesschau',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function tagesschau(endpoint = 'https://www.tagesschau.de/api2u/search'): Engine {
  return newsEngine({
    id: 'tagesschau',
    name: 'Tagesschau',
    family: 'tagesschau',
    gapMs: 1_000,
    kind: 'api',
    filterFreshness: true,
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('searchText', req.query);
      url.searchParams.set('pageSize', '10');
      url.searchParams.set('resultPage', '0');
      return { url: url.href };
    },
    parse: parseTagesschau,
  });
}
