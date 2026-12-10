/**
 * Tootfinder: a keyless full-text search over public Mastodon (fediverse) posts whose authors opted in to being
 * indexed. Mastodon's own API needs an account for that. Results link to the post on its home server.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, isoDate } from '../text.ts';
import { newsEngine, readJson, stripTags } from './news-shared.ts';

interface Toot {
  url?: string;
  uri?: string;
  content?: string;
  created_at?: string;
  spoiler?: string;
  sensitive?: boolean;
  card?: { title?: string; url?: string } | null;
}

/** The body is a JSON array, sometimes after a few lines of notices. */
function toots(body: string): Toot[] {
  const direct = readJson<Toot[]>(body);
  if (Array.isArray(direct)) return direct;
  const line = body.split('\n').find((l) => l.startsWith('[{'));
  const found = line ? readJson<Toot[]>(line) : null;
  return Array.isArray(found) ? found : [];
}

export function parseTootfinder(body: string): Parsed {
  const results = toots(body).flatMap((toot): SearchResult[] => {
    const url = toot.url || toot.uri;
    if (!url || !/^https?:\/\//.test(url) || !toot.content || toot.sensitive) return [];
    const text = stripTags(toot.content, 500);
    // Tootfinder sends "2026-10-03 22:49:57": UTC without the marker.
    const published = isoDate(toot.created_at && /^\d{4}-\d\d-\d\d \d/.test(toot.created_at) ? `${toot.created_at.replace(' ', 'T')}Z` : toot.created_at);
    const author = /^https?:\/\/([^/]+)\/@([^/]+)/.exec(url);
    return [
      {
        title: clean(toot.card?.title || text, 120),
        url,
        snippet: text,
        source: author ? `Mastodon, @${author[2]}@${author[1]}` : 'Mastodon',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function tootfinder(endpoint = 'https://www.tootfinder.ch/rest/api/search/'): Engine {
  return newsEngine({
    id: 'tootfinder',
    name: 'Tootfinder',
    family: 'tootfinder',
    gapMs: 2_000,
    kind: 'api',
    filterFreshness: true,
    max: 10,
    request(req) {
      const query = req.query.trim();
      if (query.length < 2) return null;
      return { url: `${endpoint.endsWith('/') ? endpoint : `${endpoint}/`}${encodeURIComponent(query)}` };
    },
    parse: parseTootfinder,
  });
}
