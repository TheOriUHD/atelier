/**
 * Semantic Scholar's paper search (keyless: one shared pool for everyone without a key, so it is often busy and answers
 * 429). Papers from every field with abstracts, venues and citation counts.
 */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { apiGet, authorLine, dayIso, joinParts, json, outcome, sinceDay } from './science-shared.ts';

interface Body {
  data?: {
    paperId?: string;
    title?: string;
    abstract?: string | null;
    url?: string;
    venue?: string;
    year?: number | null;
    publicationDate?: string | null;
    citationCount?: number;
    authors?: { name?: string }[];
    externalIds?: { DOI?: string; ArXiv?: string } | null;
    journal?: { name?: string } | null;
  }[];
  message?: string;
  code?: string;
}

export function parseSemanticScholar(body: string): Parsed {
  const data = json<Body>(body);
  if (data?.code === '429' || /too many requests/i.test(data?.message ?? ''))
    return { results: [], blocked: 'Semantic Scholar is busy (its shared rate limit)' };
  const results = (data?.data ?? []).flatMap((p): SearchResult[] => {
    if (!p.title || !p.paperId) return [];
    const venue = p.journal?.name || p.venue;
    const published = dayIso(p.publicationDate ?? (p.year ? String(p.year) : undefined));
    return [
      {
        title: clean(p.title, 200),
        url: p.url || `https://www.semanticscholar.org/paper/${p.paperId}`,
        snippet: clean(
          joinParts(
            authorLine((p.authors ?? []).map((a) => a.name)),
            [venue, p.year].filter(Boolean).join(', '),
            p.citationCount !== undefined ? `${p.citationCount} citations` : '',
            p.abstract,
          ),
          500,
        ),
        source: venue || 'Semantic Scholar',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function semanticScholar(endpoint = 'https://api.semanticscholar.org/graph/v1/paper/search'): Engine {
  return {
    id: 'semantic-scholar',
    name: 'Semantic Scholar',
    family: 'semantic-scholar',
    gapMs: 3_000,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({
        query: req.query,
        limit: '8',
        fields: 'title,abstract,url,venue,year,publicationDate,citationCount,authors,externalIds,journal',
      }))
        url.searchParams.set(k, v);
      const since = sinceDay(req.freshness);
      if (since) url.searchParams.set('publicationDateOrYear', `${since}:`);
      const got = await apiGet(fetch, url.href, 'Semantic Scholar', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseSemanticScholar(got.body));
    },
  };
}
