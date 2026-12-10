/** The npm registry's search API (keyless). */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Body {
  objects?: { downloads?: { weekly?: number }; updated?: string; package?: { name?: string; version?: string; description?: string; keywords?: string[]; date?: string; links?: { npm?: string } } }[];
}

export function parseNpm(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.objects ?? []).flatMap((o) => {
    const pkg = o.package;
    if (!pkg?.name) return [];
    const facts = [pkg.version ? `v${pkg.version}` : null, o.downloads?.weekly !== undefined ? `${count(o.downloads.weekly)} downloads a week` : null, pkg.keywords?.length ? `keywords: ${pkg.keywords.slice(0, 5).join(', ')}` : null].filter(Boolean).join(', ');
    return [{ title: pkg.name, url: `https://www.npmjs.com/package/${pkg.name}`, snippet: `${clean(pkg.description, 300)}${pkg.description ? ' ' : ''}(${facts})`, source: 'npm', ...dated(pkg.date ?? o.updated) }];
  });
  return { results };
}

export function npm(endpoint = 'https://registry.npmjs.org/-/v1/search'): Engine {
  return devEngine({
    id: 'npm',
    name: 'npm',
    family: 'npm',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('text', subject(req.query));
      url.searchParams.set('size', '6');
      return { url: url.href };
    },
    parse: parseNpm,
  });
}
