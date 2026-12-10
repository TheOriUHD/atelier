/** Docker Hub's catalog search (keyless; the same API its own search page calls). */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Body {
  results?: {
    name?: string;
    slug?: string;
    short_description?: string;
    source?: string;
    star_count?: number;
    updated_at?: string;
    publisher?: { name?: string };
    rate_plans?: { repositories?: { pull_count?: string }[] }[];
  }[];
}

export function parseDockerHub(body: string): Parsed {
  const json = readJson<Body>(body);
  if (!json) return { results: [] };
  const results: SearchResult[] = (json.results ?? []).flatMap((item) => {
    if (!item.slug || !item.name || !/^[\w./-]+$/.test(item.slug)) return [];
    const official = item.source === 'store' || item.source === 'official';
    const pulls = item.rate_plans?.[0]?.repositories?.[0]?.pull_count;
    const facts = [official ? 'Docker Official Image' : item.publisher?.name ? `by ${item.publisher.name}` : null, pulls ? `${pulls} pulls` : null, `${count(item.star_count)} stars`].filter(Boolean).join(', ');
    return [
      {
        title: official ? item.name : item.slug,
        url: `https://hub.docker.com/${official ? '_' : 'r'}/${item.slug}`,
        snippet: `${clean(item.short_description, 300)}${item.short_description ? ' ' : ''}(${facts})`,
        source: 'Docker Hub',
        ...dated(item.updated_at),
      },
    ];
  });
  return { results };
}

export function dockerHub(endpoint = 'https://hub.docker.com/api/search/v3/catalog/search'): Engine {
  return devEngine({
    id: 'docker-hub',
    name: 'Docker Hub',
    family: 'docker-hub',
    gapMs: 1_500,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ query: subject(req.query, 2), from: '0', size: '6' })) url.searchParams.set(k, v);
      return { url: url.href };
    },
    parse: parseDockerHub,
  });
}
