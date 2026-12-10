/**
 * Mastodon's public search on one server (mastodon.social by default). Without an account it finds accounts and
 * hashtags, not posts (Tootfinder covers posts): useful to find who writes about a subject and where it is discussed.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, isoDate } from '../text.ts';
import { newsEngine, readJson, stripTags } from './news-shared.ts';

interface Body {
  accounts?: { acct?: string; display_name?: string; note?: string; url?: string; bot?: boolean; followers_count?: number; statuses_count?: number; last_status_at?: string | null }[];
  hashtags?: { name?: string; url?: string; history?: { uses?: string; accounts?: string }[] }[];
  error?: string;
}

export function parseMastodon(body: string, server = 'mastodon.social'): Parsed {
  const json = readJson<Body>(body);
  if (json?.error && /too many requests/i.test(json.error)) return { results: [], blocked: 'Mastodon asked for a pause' };
  const tags = (json?.hashtags ?? []).flatMap((tag): SearchResult[] => {
    if (!tag.name || !tag.url) return [];
    const uses = (tag.history ?? []).reduce((n, d) => n + (Number(d.uses) || 0), 0);
    const people = (tag.history ?? []).reduce((n, d) => n + (Number(d.accounts) || 0), 0);
    return [{ title: `#${clean(tag.name, 100)} on Mastodon`, url: tag.url, snippet: `Used ${uses} times by ${people} accounts on ${server} in the last week.`, source: 'Mastodon' }];
  });
  const accounts = (json?.accounts ?? []).flatMap((a): SearchResult[] => {
    if (!a.url || !a.acct) return [];
    const last = isoDate(a.last_status_at ?? undefined);
    return [
      {
        title: clean(`${a.display_name || a.acct} (@${a.acct})${a.bot ? ', bot' : ''}`, 200),
        url: a.url,
        snippet: clean(`${a.followers_count ?? 0} followers, ${a.statuses_count ?? 0} posts. ${stripTags(a.note, 400)}`, 500),
        source: 'Mastodon',
        ...(last ? { published: last } : {}),
      },
    ];
  });
  return { results: [...tags, ...accounts] };
}

export function mastodon(endpoint = 'https://mastodon.social'): Engine {
  const server = new URL(endpoint).hostname;
  return newsEngine({
    id: 'mastodon',
    name: 'Mastodon',
    family: 'mastodon',
    gapMs: 1_500,
    kind: 'api',
    request(req) {
      const url = new URL('/api/v2/search', endpoint);
      url.searchParams.set('q', req.query);
      url.searchParams.set('resolve', 'false');
      url.searchParams.set('limit', '5');
      return { url: url.href };
    },
    parse: (body) => parseMastodon(body, server),
  });
}
