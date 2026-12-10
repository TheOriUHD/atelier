/**
 * PyPI's search results page (PyPI has no search API). PyPI puts a JavaScript client challenge in front of search for
 * clients that do not run scripts; that page is read as a block and never worked around.
 */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { challenged, dated, devEngine, subject } from './dev-shared.ts';

export function parsePyPI(html: string): Parsed {
  if (challenged(html)) return { results: [], blocked: 'PyPI asked for a challenge' };
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  for (const a of document.querySelectorAll('a.package-snippet')) {
    const href = a.getAttribute('href');
    const name = clean(a.querySelector('.package-snippet__name')?.textContent, 120);
    if (!href?.startsWith('/project/') || !name) continue;
    const version = clean(a.querySelector('.package-snippet__version')?.textContent, 40);
    const released = a.querySelector('.package-snippet__created time')?.getAttribute('datetime');
    results.push({ title: name, url: `https://pypi.org${href}`, snippet: `${clean(a.querySelector('.package-snippet__description, p')?.textContent, 300)}${version ? ` (v${version})` : ''}`, source: 'PyPI', ...dated(released) });
  }
  return { results };
}

export function pypi(endpoint = 'https://pypi.org/search/'): Engine {
  return devEngine({
    id: 'pypi',
    name: 'PyPI',
    family: 'pypi',
    gapMs: 3_000,
    kind: 'web',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('q', subject(req.query));
      return { url: url.href };
    },
    parse: parsePyPI,
  });
}
