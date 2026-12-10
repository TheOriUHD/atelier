/** Packagist's search API (keyless): PHP packages for Composer. */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, devEngine, readJson, subject } from './dev-shared.ts';

interface Body {
  results?: { name?: string; description?: string; url?: string; repository?: string; downloads?: number; favers?: number; abandoned?: boolean | string }[];
}

export function parsePackagist(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.results ?? []).flatMap((pkg) => {
    if (!pkg.name || !/^[\w.-]+\/[\w.-]+$/.test(pkg.name)) return [];
    const facts = [`${count(pkg.downloads)} downloads`, `${count(pkg.favers)} stars`, pkg.abandoned ? 'abandoned' : null, pkg.repository ? `repository ${pkg.repository}` : null].filter(Boolean).join(', ');
    return [{ title: pkg.name, url: `https://packagist.org/packages/${pkg.name}`, snippet: `${clean(pkg.description, 300)}${pkg.description ? ' ' : ''}(${facts})`, source: 'Packagist' }];
  });
  return { results };
}

export function packagist(endpoint = 'https://packagist.org/search.json'): Engine {
  return devEngine({
    id: 'packagist',
    name: 'Packagist',
    family: 'packagist',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('q', subject(req.query));
      url.searchParams.set('per_page', '6');
      return { url: url.href };
    },
    parse: parsePackagist,
  });
}
