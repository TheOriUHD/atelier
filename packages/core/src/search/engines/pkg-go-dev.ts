/** pkg.go.dev's search API (keyless): Go packages and modules. */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, devEngine, readJson, subject } from './dev-shared.ts';

interface Body {
  items?: { packagePath?: string; modulePath?: string; version?: string; synopsis?: string; importedByCounts?: { packages?: number; modules?: number } }[];
}

export function parseGoPackages(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.items ?? []).flatMap((item) => {
    if (!item.packagePath || !/^[\w.~/-]+$/.test(item.packagePath)) return [];
    const facts = [item.version, item.importedByCounts?.modules !== undefined ? `imported by ${count(item.importedByCounts.modules)} modules` : null, item.modulePath && item.modulePath !== item.packagePath ? `module ${item.modulePath}` : null].filter(Boolean).join(', ');
    return [{ title: item.packagePath, url: `https://pkg.go.dev/${item.packagePath}`, snippet: `${clean(item.synopsis, 300)}${item.synopsis ? ' ' : ''}(${facts})`, source: 'pkg.go.dev' }];
  });
  return { results: results.slice(0, 8) };
}

export function pkgGoDev(endpoint = 'https://pkg.go.dev/v1/search'): Engine {
  return devEngine({
    id: 'pkg-go-dev',
    name: 'pkg.go.dev',
    family: 'pkg-go-dev',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('q', subject(req.query));
      return { url: url.href };
    },
    parse: parseGoPackages,
  });
}
