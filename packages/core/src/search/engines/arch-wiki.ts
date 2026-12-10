/** The ArchWiki through its MediaWiki search API (keyless): Linux configuration that holds well beyond Arch. */
import type { Engine, Parsed } from '../types.ts';
import { devEngine, mediaWikiRequest, parseMediaWiki } from './dev-shared.ts';

export function parseArchWiki(body: string): Parsed {
  return parseMediaWiki(body, 'https://wiki.archlinux.org/title/', 'Arch Wiki');
}

export function archWiki(endpoint = 'https://wiki.archlinux.org/api.php'): Engine {
  return devEngine({
    id: 'arch-wiki',
    name: 'Arch Wiki',
    family: 'arch-wiki',
    gapMs: 1_500,
    kind: 'api',
    request: (req) => ({ url: mediaWikiRequest(endpoint, req.query) }),
    parse: parseArchWiki,
  });
}
