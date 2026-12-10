/** The Directory of Open Access Journals' article search (keyless): peer-reviewed open-access articles, each free to read. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean, isoDate } from '../text.ts';
import { apiGet, authorLine, isoFromParts, joinParts, json, outcome, plain, sinceDay } from './science-shared.ts';

interface Body {
  results?: {
    id?: string;
    created_date?: string;
    bibjson?: {
      title?: string;
      abstract?: string;
      year?: string;
      month?: string;
      author?: { name?: string }[];
      journal?: { title?: string; publisher?: string };
      identifier?: { id?: string; type?: string }[];
      link?: { url?: string; type?: string }[];
    };
  }[];
  error?: string;
}

export function parseDoaj(body: string): Parsed {
  const data = json<Body>(body);
  const results = (data?.results ?? []).flatMap((r): SearchResult[] => {
    const b = r.bibjson;
    if (!b?.title || !r.id) return [];
    const doi = b.identifier?.find((i) => i.type?.toLowerCase() === 'doi')?.id;
    const fulltext = b.link?.find((l) => l.type === 'fulltext' && /^https?:\/\//.test(l.url ?? ''))?.url;
    const journal = b.journal?.title;
    const published = b.year ? isoFromParts([b.year, b.month ?? 1]) : isoDate(r.created_date);
    return [
      {
        title: plain(b.title, 200),
        url: fulltext ?? (doi ? `https://doi.org/${doi}` : `https://doaj.org/article/${r.id}`),
        snippet: clean(
          joinParts(
            authorLine((b.author ?? []).map((a) => a.name)),
            [journal, b.year].filter(Boolean).join(', '),
            'Open access',
            plain(b.abstract, 400),
          ),
          500,
        ),
        source: journal || 'DOAJ',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function doaj(endpoint = 'https://doaj.org/api/search/articles/'): Engine {
  return {
    id: 'doaj',
    name: 'DOAJ',
    family: 'doaj',
    // DOAJ allows 2 requests a second, with a small burst.
    gapMs: 600,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      // The query is part of the path, in Elasticsearch's query-string syntax: a slash or a stray colon would break it.
      let query = req.query.replace(/[/\\]/g, ' ');
      const since = sinceDay(req.freshness);
      if (since) query = `(${query}) AND bibjson.year:[${since.slice(0, 4)} TO *]`;
      const base = endpoint.endsWith('/') ? endpoint : `${endpoint}/`;
      const url = new URL(encodeURIComponent(query), base);
      url.searchParams.set('pageSize', '8');
      const got = await apiGet(fetch, url.href, 'DOAJ', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseDoaj(got.body));
    },
  };
}
