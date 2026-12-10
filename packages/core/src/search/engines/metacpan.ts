/** MetaCPAN's Elasticsearch API (keyless): Perl modules, by the name in their documentation. */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Body {
  hits?: { hits?: { _source?: { documentation?: string; abstract?: string | null; author?: string; release?: string; date?: string } }[] };
}

export function parseMetaCpan(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.hits?.hits ?? []).flatMap((hit) => {
    const doc = hit._source;
    if (!doc?.documentation || !/^[\w:]+$/.test(doc.documentation)) return [];
    const facts = [doc.release, doc.author ? `by ${doc.author}` : null].filter(Boolean).join(', ');
    return [{ title: doc.documentation, url: `https://metacpan.org/pod/${doc.documentation}`, snippet: `${clean(doc.abstract, 300)}${doc.abstract ? ' ' : ''}(${facts})`, source: 'MetaCPAN', ...dated(doc.date) }];
  });
  return { results };
}

export function metaCpan(endpoint = 'https://fastapi.metacpan.org/v1/file/_search'): Engine {
  return devEngine({
    id: 'metacpan',
    name: 'MetaCPAN',
    family: 'metacpan',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const query = {
        query: {
          bool: {
            must: [{ multi_match: { query: subject(req.query), type: 'most_fields', fields: ['documentation', 'documentation.*'] } }],
            filter: [{ exists: { field: 'documentation' } }, { term: { status: 'latest' } }, { term: { indexed: true } }, { term: { authorized: true } }],
          },
        },
        _source: ['documentation', 'abstract', 'author', 'release', 'date'],
        size: 6,
      };
      return { url: endpoint, init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query) } };
    },
    parse: parseMetaCpan,
  });
}
