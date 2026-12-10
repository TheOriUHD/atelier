/** Hugging Face's model search API (keyless): models by name, most downloaded first. Its search matches one run of the id, so it gets one word. */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { count, dated, devEngine, readJson, subject } from './dev-shared.ts';

interface Model {
  id?: string;
  likes?: number;
  downloads?: number;
  pipeline_tag?: string;
  library_name?: string;
  tags?: string[];
  createdAt?: string;
  private?: boolean;
}

export function parseHuggingFace(body: string): Parsed {
  const json = readJson<Model[]>(body);
  if (!Array.isArray(json)) return { results: [] };
  const results: SearchResult[] = json.flatMap((m) => {
    if (!m.id || m.private || !/^[\w.-]+(?:\/[\w.-]+)?$/.test(m.id)) return [];
    const license = m.tags?.find((t) => t.startsWith('license:'))?.slice(8);
    const facts = [m.pipeline_tag, m.library_name, license ? `license ${license}` : null, `${count(m.downloads)} downloads last month`, `${count(m.likes)} likes`].filter(Boolean).join(', ');
    return [{ title: m.id, url: `https://huggingface.co/${m.id}`, snippet: `Model on Hugging Face (${facts})`, source: 'Hugging Face', ...dated(m.createdAt) }];
  });
  return { results };
}

export function huggingFace(endpoint = 'https://huggingface.co/api/models'): Engine {
  return devEngine({
    id: 'hugging-face',
    name: 'Hugging Face',
    family: 'hugging-face',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ search: subject(req.query, 1), sort: 'downloads', direction: '-1', limit: '6' })) url.searchParams.set(k, v);
      return { url: url.href };
    },
    parse: parseHuggingFace,
    share: 0.2,
  });
}
