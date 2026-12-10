/** Open Library's search (keyless): books by title, author or subject, one result per work with its editions counted. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { apiGet, authorLine, isoFromParts, joinParts, json, outcome } from './science-shared.ts';

interface Body {
  docs?: {
    key?: string;
    title?: string;
    subtitle?: string;
    author_name?: string[];
    first_publish_year?: number;
    edition_count?: number;
    publisher?: string[];
    subject?: string[];
  }[];
}

export function parseOpenLibrary(body: string): Parsed {
  const data = json<Body>(body);
  const results = (data?.docs ?? []).flatMap((d): SearchResult[] => {
    if (!d.title || !d.key?.startsWith('/works/')) return [];
    const published = d.first_publish_year ? isoFromParts([d.first_publish_year]) : undefined;
    return [
      {
        title: clean(d.subtitle ? `${d.title}: ${d.subtitle}` : d.title, 200),
        url: `https://openlibrary.org${d.key}`,
        snippet: clean(
          joinParts(
            authorLine(d.author_name ?? []),
            d.first_publish_year ? `first published ${d.first_publish_year}` : '',
            d.edition_count ? `${d.edition_count} edition${d.edition_count === 1 ? '' : 's'}` : '',
            d.subject?.length ? `subjects: ${d.subject.slice(0, 5).join(', ')}` : '',
          ),
          500,
        ),
        source: 'Open Library',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function openLibrary(endpoint = 'https://openlibrary.org/search.json'): Engine {
  return {
    id: 'open-library',
    name: 'Open Library',
    family: 'open-library',
    gapMs: 1_000,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({
        q: req.query,
        limit: '8',
        fields: 'key,title,subtitle,author_name,first_publish_year,edition_count,subject',
      }))
        url.searchParams.set(k, v);
      const got = await apiGet(fetch, url.href, 'Open Library', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseOpenLibrary(got.body));
    },
  };
}
