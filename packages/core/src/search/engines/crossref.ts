/** Crossref's works search (keyless; a `mailto` would only move a request to the polite pool): every DOI, any publisher. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { apiGet, authorLine, isoFromParts, joinParts, json, outcome, plain, sinceDay } from './science-shared.ts';

interface DateParts {
  'date-parts'?: (number | string)[][];
}

interface Body {
  message?: {
    items?: {
      DOI?: string;
      URL?: string;
      title?: string[];
      abstract?: string;
      'container-title'?: string[];
      publisher?: string;
      type?: string;
      author?: { given?: string; family?: string; name?: string }[];
      published?: DateParts;
      issued?: DateParts;
    }[];
  };
}

export function parseCrossref(body: string): Parsed {
  const data = json<Body>(body);
  const results = (data?.message?.items ?? []).flatMap((w): SearchResult[] => {
    const title = w.title?.[0];
    if (!title || !w.DOI) return [];
    const journal = w['container-title']?.[0];
    const published = isoFromParts((w.published ?? w.issued)?.['date-parts']?.[0]);
    const authors = (w.author ?? []).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(' '));
    return [
      {
        title: plain(title, 200),
        url: w.URL?.startsWith('http') ? w.URL.replace(/^http:/, 'https:') : `https://doi.org/${w.DOI}`,
        snippet: clean(
          joinParts(
            authorLine(authors),
            [journal || w.publisher, published?.slice(0, 4)].filter(Boolean).join(', '),
            w.type?.replace(/-/g, ' '),
            `DOI ${w.DOI}`,
            plain(w.abstract, 400),
          ),
          500,
        ),
        source: journal || w.publisher || 'Crossref',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function crossref(endpoint = 'https://api.crossref.org/works'): Engine {
  return {
    id: 'crossref',
    name: 'Crossref',
    family: 'crossref',
    // The public pool allows a few requests a second; one at a time is plenty.
    gapMs: 1_000,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({
        query: req.query,
        rows: '8',
        select: 'DOI,URL,title,abstract,container-title,publisher,type,author,published,issued',
      }))
        url.searchParams.set(k, v);
      const since = sinceDay(req.freshness);
      if (since) url.searchParams.set('filter', `from-pub-date:${since}`);
      const got = await apiGet(fetch, url.href, 'Crossref', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseCrossref(got.body));
    },
  };
}
