/**
 * OpenAlex's works search. Keyless requests share a small daily budget per address (about a hundred searches); when it
 * is spent the API answers 429, which is a block like any other.
 */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { apiGet, authorLine, dayIso, joinParts, json, outcome, sinceDay } from './science-shared.ts';

interface Body {
  results?: {
    id?: string;
    doi?: string | null;
    display_name?: string | null;
    publication_date?: string | null;
    type?: string | null;
    cited_by_count?: number;
    primary_location?: { landing_page_url?: string | null; source?: { display_name?: string | null } | null } | null;
    authorships?: { author?: { display_name?: string | null } }[];
    abstract_inverted_index?: Record<string, number[]> | null;
  }[];
  error?: string;
}

/** OpenAlex sends abstracts as word → positions; this puts the words back in order. */
export function invertedAbstract(index: Record<string, number[]> | null | undefined): string {
  if (!index) return '';
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index))
    for (const p of positions) if (p >= 0 && p < 5_000) words[p] = word;
  return words.filter(Boolean).join(' ');
}

export function parseOpenAlex(body: string): Parsed {
  const data = json<Body>(body);
  const results = (data?.results ?? []).flatMap((w): SearchResult[] => {
    if (!w.display_name || !w.id) return [];
    const journal = w.primary_location?.source?.display_name ?? undefined;
    const published = dayIso(w.publication_date);
    return [
      {
        title: clean(w.display_name, 200),
        url: w.doi || w.primary_location?.landing_page_url || w.id,
        snippet: clean(
          joinParts(
            authorLine((w.authorships ?? []).map((a) => a.author?.display_name)),
            [journal, w.publication_date?.slice(0, 4)].filter(Boolean).join(', '),
            w.cited_by_count !== undefined ? `${w.cited_by_count} citations` : '',
            invertedAbstract(w.abstract_inverted_index),
          ),
          500,
        ),
        source: journal || 'OpenAlex',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function openAlex(endpoint = 'https://api.openalex.org/works'): Engine {
  return {
    id: 'openalex',
    name: 'OpenAlex',
    family: 'openalex',
    gapMs: 1_000,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({
        search: req.query,
        per_page: '8',
        select:
          'id,doi,display_name,publication_date,type,primary_location,authorships,cited_by_count,abstract_inverted_index',
      }))
        url.searchParams.set(k, v);
      const since = sinceDay(req.freshness);
      if (since) url.searchParams.set('filter', `from_publication_date:${since}`);
      const got = await apiGet(fetch, url.href, 'OpenAlex', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseOpenAlex(got.body));
    },
  };
}
