/** The Internet Archive's advanced search (keyless): digitised books, films, recordings and software, by item. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { aboutQuery, clean } from '../text.ts';
import { apiGet, dayIso, joinParts, json, outcome, plain, sinceDay } from './science-shared.ts';

type Text = string | string[] | undefined;

interface Body {
  response?: {
    docs?: {
      identifier?: string;
      title?: Text;
      description?: Text;
      date?: string;
      mediatype?: string;
      creator?: Text;
    }[];
  };
  error?: string;
}

const first = (v: Text): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? ''));

export function parseInternetArchive(body: string): Parsed {
  const data = json<Body>(body);
  const results = (data?.response?.docs ?? []).flatMap((d): SearchResult[] => {
    if (!d.identifier || !first(d.title)) return [];
    const published = dayIso(d.date);
    const creator = Array.isArray(d.creator) ? d.creator.slice(0, 3).join(', ') : d.creator;
    return [
      {
        title: clean(first(d.title), 200),
        url: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
        snippet: clean(
          joinParts(
            [d.mediatype, d.date?.slice(0, 4)].filter(Boolean).join(', '),
            creator ? `by ${clean(creator, 120)}` : '',
            plain(first(d.description), 400),
          ),
          500,
        ),
        source: 'Internet Archive',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function internetArchive(endpoint = 'https://archive.org/advancedsearch.php'): Engine {
  return {
    id: 'internet-archive',
    name: 'Internet Archive',
    family: 'internet-archive',
    gapMs: 1_000,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const since = sinceDay(req.freshness);
      // Lucene syntax: the query as typed, and for freshness the date the item was added to the archive.
      const q = since
        ? `(${req.query}) AND publicdate:[${since} TO ${new Date().toISOString().slice(0, 10)}]`
        : req.query;
      const url = new URL(endpoint);
      url.searchParams.set('q', q);
      for (const f of ['identifier', 'title', 'description', 'date', 'mediatype', 'creator'])
        url.searchParams.append('fl[]', f);
      url.searchParams.set('rows', '8');
      url.searchParams.set('output', 'json');
      const got = await apiGet(fetch, url.href, 'Internet Archive', signal);
      if ('failed' in got) return got.failed;
      // Its ranking is loose (any word matches); a result must share at least half of the query's words.
      const parsed = parseInternetArchive(got.body);
      return outcome({ results: parsed.results.filter((r) => aboutQuery(req.query, r)) });
    },
  };
}
