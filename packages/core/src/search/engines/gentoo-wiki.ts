/** The Gentoo Wiki through its MediaWiki search API (keyless). */
import type { Engine, Parsed } from '../types.ts';
import { devEngine, mediaWikiRequest, parseMediaWiki } from './dev-shared.ts';

export function parseGentooWiki(body: string): Parsed {
  return parseMediaWiki(body, 'https://wiki.gentoo.org/wiki/', 'Gentoo Wiki');
}

export function gentooWiki(endpoint = 'https://wiki.gentoo.org/api.php'): Engine {
  return devEngine({
    id: 'gentoo-wiki',
    name: 'Gentoo Wiki',
    family: 'gentoo-wiki',
    gapMs: 1_500,
    kind: 'api',
    request: (req) => ({ url: mediaWikiRequest(endpoint, req.query) }),
    parse: parseGentooWiki,
  });
}
