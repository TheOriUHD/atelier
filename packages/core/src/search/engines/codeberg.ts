/**
 * Codeberg's repository search through the Gitea/Forgejo API (keyless). Codeberg sheds search load with HTTP 429 and a
 * plain-text apology when it is busy, which is a refusal like any other.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Body {
  ok?: boolean;
  data?: { full_name?: string; html_url?: string; description?: string; stars_count?: number; forks_count?: number; language?: string; updated_at?: string; archived?: boolean; fork?: boolean; mirror?: boolean }[];
}

export function parseCodeberg(body: string, source = 'Codeberg'): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.data ?? []).flatMap((repo) => {
    if (!repo.full_name || !repo.html_url?.startsWith('https://')) return [];
    const facts = [`${count(repo.stars_count)} stars`, repo.language || null, repo.updated_at ? `updated ${repo.updated_at.slice(0, 10)}` : null, repo.archived ? 'archived' : null, repo.mirror ? 'mirror' : null, repo.fork ? 'fork' : null].filter(Boolean).join(', ');
    return [{ title: repo.full_name, url: repo.html_url, snippet: `${clean(repo.description, 300)}${repo.description ? ' ' : ''}(${facts})`, source, ...dated(repo.updated_at) }];
  });
  return { results };
}

export function codeberg(endpoint = 'https://codeberg.org/api/v1/repos/search'): Engine {
  return devEngine({
    id: 'codeberg',
    name: 'Codeberg',
    family: 'codeberg',
    gapMs: 2_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ q: subject(req.query, 2), sort: 'stars', order: 'desc', limit: '6' })) url.searchParams.set(k, v);
      return { url: url.href };
    },
    parse: (body) => parseCodeberg(body),
  });
}
