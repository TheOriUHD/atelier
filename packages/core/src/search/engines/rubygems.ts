/** RubyGems.org's search API (keyless; its published limit is ten requests a second per address). */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { count, devEngine, readJson, subject } from './dev-shared.ts';

interface Gem {
  name?: string;
  version?: string;
  info?: string;
  downloads?: number;
  project_uri?: string;
  source_code_uri?: string | null;
  homepage_uri?: string | null;
  licenses?: string[] | null;
}

export function parseRubyGems(body: string): Parsed {
  const json = readJson<Gem[]>(body);
  if (!Array.isArray(json)) return { results: [] };
  const results: SearchResult[] = json.slice(0, 8).flatMap((gem) => {
    if (!gem.name || !/^[\w.-]+$/.test(gem.name)) return [];
    const facts = [gem.version ? `v${gem.version}` : null, `${count(gem.downloads)} downloads`, gem.licenses?.length ? gem.licenses.join('/') : null, gem.source_code_uri ? `source ${gem.source_code_uri}` : null].filter(Boolean).join(', ');
    return [{ title: gem.name, url: `https://rubygems.org/gems/${gem.name}`, snippet: `${clean(gem.info, 300)}${gem.info ? ' ' : ''}(${facts})`, source: 'RubyGems' }];
  });
  return { results };
}

export function rubyGems(endpoint = 'https://rubygems.org/api/v1/search.json'): Engine {
  return devEngine({
    id: 'rubygems',
    name: 'RubyGems',
    family: 'rubygems',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('query', subject(req.query));
      return { url: url.href };
    },
    parse: parseRubyGems,
  });
}
