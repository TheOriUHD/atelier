/** Travel guides to places: getting there, getting around, what to see (English Wikivoyage). MediaWiki's keyless search API. */
import type { Engine, Parsed, SearchRequest } from '../types.ts';
import {
  WIKIMEDIA_FAMILY,
  WIKIMEDIA_GAP_MS,
  mediaWikiSearch,
  outcome,
  parseMediaWikiSearch,
} from './science-shared.ts';

export function parseWikivoyage(body: string, origin = 'https://en.wikivoyage.org'): Parsed {
  return parseMediaWikiSearch(body, origin, 'Wikivoyage');
}

export function wikivoyage(endpoint = 'https://en.wikivoyage.org/w/api.php'): Engine {
  return {
    id: 'wikivoyage',
    name: 'Wikivoyage',
    family: WIKIMEDIA_FAMILY,
    gapMs: WIKIMEDIA_GAP_MS,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const got = await mediaWikiSearch(endpoint, req.query, 'Wikivoyage', fetch, signal);
      if ('failed' in got) return got.failed;
      return outcome(parseWikivoyage(got.body, new URL(endpoint).origin));
    },
  };
}
