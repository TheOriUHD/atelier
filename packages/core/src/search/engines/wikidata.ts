/** Wikidata's entity search (keyless): people, places, works and things by name, each with its one-line description. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { WIKIMEDIA_FAMILY, WIKIMEDIA_GAP_MS, apiGet, json, outcome } from './science-shared.ts';

interface Body {
  search?: {
    id?: string;
    label?: string;
    description?: string;
    concepturi?: string;
    url?: string;
    aliases?: string[];
    match?: { type?: string; text?: string };
  }[];
  error?: { code?: string };
}

export function parseWikidata(body: string): Parsed {
  const data = json<Body>(body);
  if (data?.error?.code === 'ratelimited') return { results: [], blocked: 'Wikidata asked for a pause' };
  const results = (data?.search ?? []).flatMap((e): SearchResult[] => {
    if (!e.id || !/^[QPL]\d+$/.test(e.id)) return [];
    const alias = e.match?.type === 'alias' && e.match.text ? `also known as ${e.match.text}` : '';
    return [
      {
        title: clean(e.label || e.id, 200),
        url: `https://www.wikidata.org/wiki/${e.id.startsWith('P') ? `Property:${e.id}` : e.id.startsWith('L') ? `Lexeme:${e.id}` : e.id}`,
        snippet: clean([e.description, alias, `Wikidata ${e.id}`].filter(Boolean).join('. '), 500),
        source: 'Wikidata',
      },
    ];
  });
  return { results };
}

export function wikidata(endpoint = 'https://www.wikidata.org/w/api.php'): Engine {
  return {
    id: 'wikidata',
    name: 'Wikidata',
    family: WIKIMEDIA_FAMILY,
    gapMs: WIKIMEDIA_GAP_MS,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({
        action: 'wbsearchentities',
        search: req.query,
        language: 'en',
        uselang: 'en',
        type: 'item',
        limit: '8',
        format: 'json',
      }))
        url.searchParams.set(k, v);
      const got = await apiGet(fetch, url.href, 'Wikidata', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseWikidata(got.body));
    },
  };
}
