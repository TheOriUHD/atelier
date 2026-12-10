/**
 * Reddit's public JSON search (the results page with `.json`): threads where people discuss a product, a problem or a
 * story, with the subreddit, score and comment count. Reddit refuses many addresses outright (a "blocked by network
 * security" page with HTTP 403); that is read as a block, never worked around.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, isoDate } from '../text.ts';
import { newsEngine, plainMarkdown, readJson } from './news-shared.ts';

const T = { day: 'day', week: 'week', month: 'month', year: 'year' } as const;

interface Body {
  data?: {
    children?: {
      kind?: string;
      data?: {
        title?: string;
        permalink?: string;
        url?: string;
        selftext?: string;
        subreddit_name_prefixed?: string;
        score?: number;
        num_comments?: number;
        created_utc?: number;
        over_18?: boolean;
        is_self?: boolean;
      };
    }[];
  };
  error?: number;
  message?: string;
}

export function parseReddit(body: string): Parsed {
  const json = readJson<Body>(body);
  if (json?.error === 429) return { results: [], blocked: 'Reddit asked for a pause' };
  if (json?.error === 403) return { results: [], blocked: 'Reddit refused this address' };
  const results = (json?.data?.children ?? []).flatMap(({ kind, data }): SearchResult[] => {
    if (kind !== 't3' || !data?.title || !data.permalink || data.over_18) return [];
    const thread = `https://www.reddit.com${data.permalink}`;
    const comments = data.num_comments ?? 0;
    const link = !data.is_self && data.url && /^https?:\/\//.test(data.url) && !data.url.startsWith(thread) ? ` Link: ${data.url}.` : '';
    const published = isoDate(data.created_utc);
    return [
      {
        title: clean(data.title, 200),
        url: thread,
        snippet: clean(`Score ${data.score ?? 0}, ${comments} comment${comments === 1 ? '' : 's'}.${link} ${plainMarkdown(data.selftext, 380)}`, 500),
        source: data.subreddit_name_prefixed ? `Reddit, ${data.subreddit_name_prefixed}` : 'Reddit',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function reddit(endpoint = 'https://www.reddit.com/search.json'): Engine {
  return newsEngine({
    id: 'reddit',
    name: 'Reddit',
    family: 'reddit',
    gapMs: 3_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('q', req.query);
      url.searchParams.set('limit', '10');
      url.searchParams.set('sort', 'relevance');
      url.searchParams.set('type', 'link');
      url.searchParams.set('raw_json', '1');
      if (req.freshness) url.searchParams.set('t', T[req.freshness]);
      return { url: url.href };
    },
    parse: parseReddit,
  });
}
