/** Sourced quotations by people, works and topics (English Wikiquote). MediaWiki's keyless search API. */
import type { Engine, Parsed, SearchRequest } from '../types.ts';
import {
  WIKIMEDIA_FAMILY,
  WIKIMEDIA_GAP_MS,
  mediaWikiSearch,
  outcome,
  parseMediaWikiSearch,
} from './science-shared.ts';

export function parseWikiquote(body: string, origin = 'https://en.wikiquote.org'): Parsed {
  return parseMediaWikiSearch(body, origin, 'Wikiquote');
}

export function wikiquote(endpoint = 'https://en.wikiquote.org/w/api.php'): Engine {
  return {
    id: 'wikiquote',
    name: 'Wikiquote',
    family: WIKIMEDIA_FAMILY,
    gapMs: WIKIMEDIA_GAP_MS,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const got = await mediaWikiSearch(endpoint, req.query, 'Wikiquote', fetch, signal);
      if ('failed' in got) return got.failed;
      return outcome(parseWikiquote(got.body, new URL(endpoint).origin));
    },
  };
}
