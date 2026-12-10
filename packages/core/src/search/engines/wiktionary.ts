/** Definitions, etymology, pronunciation and translations of words (English Wiktionary). MediaWiki's keyless search API. */
import type { Engine, Parsed, SearchRequest } from '../types.ts';
import {
  WIKIMEDIA_FAMILY,
  WIKIMEDIA_GAP_MS,
  mediaWikiSearch,
  outcome,
  parseMediaWikiSearch,
} from './science-shared.ts';

export function parseWiktionary(body: string, origin = 'https://en.wiktionary.org'): Parsed {
  return parseMediaWikiSearch(body, origin, 'Wiktionary');
}

export function wiktionary(endpoint = 'https://en.wiktionary.org/w/api.php'): Engine {
  return {
    id: 'wiktionary',
    name: 'Wiktionary',
    family: WIKIMEDIA_FAMILY,
    gapMs: WIKIMEDIA_GAP_MS,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const got = await mediaWikiSearch(endpoint, req.query, 'Wiktionary', fetch, signal);
      if ('failed' in got) return got.failed;
      return outcome(parseWiktionary(got.body, new URL(endpoint).origin));
    },
  };
}
