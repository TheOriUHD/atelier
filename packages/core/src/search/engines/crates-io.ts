/** crates.io's API (keyless; its crawler policy asks for one request a second and a User-Agent that names the client). */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Body {
  crates?: { name?: string; description?: string | null; max_stable_version?: string | null; max_version?: string; downloads?: number; recent_downloads?: number | null; updated_at?: string; repository?: string | null; yanked?: boolean }[];
  errors?: { detail?: string }[];
}

export function parseCrates(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.crates ?? []).flatMap((c) => {
    if (!c.name || c.yanked) return [];
    const version = c.max_stable_version ?? c.max_version;
    const facts = [version ? `v${version}` : null, `${count(c.downloads)} downloads`, c.recent_downloads ? `${count(c.recent_downloads)} in 90 days` : null, c.repository ? `repository ${c.repository}` : null].filter(Boolean).join(', ');
    return [{ title: c.name, url: `https://crates.io/crates/${encodeURIComponent(c.name)}`, snippet: `${clean(c.description, 300)}${c.description ? ' ' : ''}(${facts})`, source: 'crates.io', ...dated(c.updated_at) }];
  });
  return { results };
}

export function cratesIo(endpoint = 'https://crates.io/api/v1/crates'): Engine {
  return devEngine({
    id: 'crates-io',
    name: 'crates.io',
    family: 'crates-io',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('q', subject(req.query));
      url.searchParams.set('per_page', '6');
      return { url: url.href };
    },
    parse: parseCrates,
  });
}
