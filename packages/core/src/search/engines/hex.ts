/** Hex's package API (keyless; Hex allows about 100 unauthenticated requests a minute): Elixir and Erlang packages. */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Pkg {
  name?: string;
  html_url?: string;
  docs_html_url?: string | null;
  meta?: { description?: string | null; licenses?: string[] };
  downloads?: { all?: number; recent?: number };
  latest_stable_version?: string | null;
  latest_version?: string;
  updated_at?: string;
}

export function parseHex(body: string): Parsed {
  const json = readJson<Pkg[]>(body);
  if (!Array.isArray(json)) return { results: [] };
  const results: SearchResult[] = json.flatMap((pkg) => {
    if (!pkg.name || !pkg.html_url?.startsWith('https://hex.pm/')) return [];
    const version = pkg.latest_stable_version ?? pkg.latest_version;
    const facts = [version ? `v${version}` : null, `${count(pkg.downloads?.all)} downloads`, pkg.docs_html_url ? `docs ${pkg.docs_html_url}` : null].filter(Boolean).join(', ');
    const about = pkg.meta?.description;
    return [{ title: pkg.name, url: pkg.html_url, snippet: `${clean(about, 300)}${about ? ' ' : ''}(${facts})`, source: 'Hex', ...dated(pkg.updated_at) }];
  });
  return { results };
}

export function hex(endpoint = 'https://hex.pm/api/packages'): Engine {
  return devEngine({
    id: 'hex',
    name: 'Hex',
    family: 'hex',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ search: subject(req.query), sort: 'recent_downloads', per_page: '6' })) url.searchParams.set(k, v);
      return { url: url.href };
    },
    parse: parseHex,
  });
}
