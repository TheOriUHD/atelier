/**
 * arXiv's search API (export.arxiv.org, Atom, keyless): preprints in physics, maths, computer science, biology. arXiv
 * asks for one request every three seconds.
 */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean, decodeEntities, isoDate, keywords } from '../text.ts';
import { apiGet, authorLine, joinParts, outcome, sinceDay } from './science-shared.ts';

function field(block: string, tag: string): string {
  const found = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return found ? decodeEntities(found[1]!.trim()) : '';
}

export function parseArxiv(body: string): Parsed {
  const results = [...body.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].flatMap((m): SearchResult[] => {
    const block = m[1]!;
    const id = field(block, 'id');
    // A malformed query comes back as one entry titled "Error" whose id is an errors page.
    if (!id || /\/api\/errors/.test(id)) return [];
    const link =
      /<link[^>]*href="([^"]+)"[^>]*rel="alternate"/i.exec(block)?.[1] ??
      /<link[^>]*rel="alternate"[^>]*href="([^"]+)"/i.exec(block)?.[1] ??
      id;
    const url = decodeEntities(link).replace(/^http:/, 'https:');
    const authors = [...block.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)].map((a) => decodeEntities(a[1]!));
    const category = /<arxiv:primary_category[^>]*term="([^"]+)"/i.exec(block)?.[1];
    const journal = field(block, 'arxiv:journal_ref');
    const published = isoDate(field(block, 'published'));
    return [
      {
        title: clean(field(block, 'title'), 200),
        url,
        snippet: clean(
          joinParts(authorLine(authors), category ? `arXiv ${category}` : '', journal, field(block, 'summary')),
          500,
        ),
        source: 'arXiv',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function arxiv(endpoint = 'https://export.arxiv.org/api/query'): Engine {
  return {
    id: 'arxiv',
    name: 'arXiv',
    family: 'arxiv',
    gapMs: 3_000,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      // Every word must match somewhere in the record; field prefixes and quotes in the words would be read as syntax.
      const words = keywords(req.query, 8)
        .map((w) => w.replace(/[":()[\]]/g, ''))
        .filter(Boolean);
      let q = words.map((w) => `all:${w}`).join(' AND ');
      const since = sinceDay(req.freshness);
      if (since) q += ` AND submittedDate:[${since.replace(/-/g, '')}0000 TO 299912312359]`;
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ search_query: q, start: '0', max_results: '8', sortBy: 'relevance' }))
        url.searchParams.set(k, v);
      const got = await apiGet(fetch, url.href, 'arXiv', signal, 'application/atom+xml');
      if ('failed' in got) return got.failed;
      return outcome(parseArxiv(got.body));
    },
  };
}
