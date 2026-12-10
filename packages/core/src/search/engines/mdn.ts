/** MDN Web Docs' own site search API (keyless): web platform reference, with the matching passage. */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { devEngine, plain, readJson } from './dev-shared.ts';

interface Body {
  documents?: { mdn_url?: string; title?: string; summary?: string; highlight?: { body?: string[] } }[];
}

export function parseMdn(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.documents ?? []).flatMap((doc) => {
    if (!doc.title || !doc.mdn_url?.startsWith('/')) return [];
    const passage = doc.highlight?.body?.[0] ? ` … ${plain(doc.highlight.body[0], 200)}` : '';
    return [{ title: clean(doc.title, 200), url: `https://developer.mozilla.org${doc.mdn_url}`, snippet: clean(`${clean(doc.summary, 300)}${passage}`, 500), source: 'MDN' }];
  });
  return { results };
}

export function mdn(endpoint = 'https://developer.mozilla.org/api/v1/search'): Engine {
  return devEngine({
    id: 'mdn',
    name: 'MDN Web Docs',
    family: 'mdn',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ q: req.query, locale: 'en-US', size: '8' })) url.searchParams.set(k, v);
      return { url: url.href };
    },
    parse: parseMdn,
  });
}
