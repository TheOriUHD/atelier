/** GitLab.com's public project search (keyless; GitLab allows a few hundred unauthenticated requests a minute per address). */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Project {
  name_with_namespace?: string;
  path_with_namespace?: string;
  web_url?: string;
  description?: string | null;
  star_count?: number;
  forks_count?: number;
  topics?: string[];
  last_activity_at?: string;
}

export function parseGitLab(body: string): Parsed {
  const json = readJson<Project[] | { message?: string }>(body);
  if (!Array.isArray(json)) return { results: [] };
  const results: SearchResult[] = json.flatMap((p) => {
    if (!p.path_with_namespace || !p.web_url?.startsWith('https://')) return [];
    const facts = [`${count(p.star_count)} stars`, `${count(p.forks_count)} forks`, p.topics?.length ? `topics: ${p.topics.slice(0, 5).join(', ')}` : null, p.last_activity_at ? `last activity ${p.last_activity_at.slice(0, 10)}` : null].filter(Boolean).join(', ');
    return [{ title: p.path_with_namespace, url: p.web_url, snippet: `${clean(p.description, 300)}${p.description ? ' ' : ''}(${facts})`, source: 'GitLab', ...dated(p.last_activity_at) }];
  });
  return { results };
}

export function gitLab(endpoint = 'https://gitlab.com/api/v4/projects'): Engine {
  return devEngine({
    id: 'gitlab',
    name: 'GitLab',
    family: 'gitlab',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ search: subject(req.query, 2), order_by: 'star_count', sort: 'desc', per_page: '6', simple: 'true' })) url.searchParams.set(k, v);
      return { url: url.href };
    },
    parse: parseGitLab,
  });
}
