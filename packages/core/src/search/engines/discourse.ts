/**
 * A Discourse forum's public search (discuss.python.org by default; any public Discourse forum works as the
 * endpoint). One result per topic: the best-matching post's passage, the reply count and whether it has an accepted
 * answer. Each forum is its own backend, so the family carries its host.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { FRESHNESS_DAYS, clean, decodeEntities, isoDate } from '../text.ts';
import { newsEngine, readJson } from './news-shared.ts';

interface Body {
  posts?: { id?: number; topic_id?: number; post_number?: number; blurb?: string; username?: string; created_at?: string }[];
  topics?: { id?: number; title?: string; slug?: string; posts_count?: number; created_at?: string; closed?: boolean; has_accepted_answer?: boolean }[];
  error_type?: string;
  errors?: string[];
}

export function parseDiscourse(body: string, base = 'https://discuss.python.org'): Parsed {
  const json = readJson<Body>(body);
  if (json?.error_type === 'rate_limit') return { results: [], blocked: `${new URL(base).hostname} asked for a pause` };
  const topics = new Map((json?.topics ?? []).map((t) => [t.id, t]));
  const seen = new Set<number>();
  const site = new URL(base).hostname;
  const results = (json?.posts ?? []).flatMap((post): SearchResult[] => {
    const topic = topics.get(post.topic_id);
    if (!topic?.title || !topic.id || seen.has(topic.id)) return [];
    seen.add(topic.id);
    const replies = Math.max(0, (topic.posts_count ?? 1) - 1);
    const state = topic.has_accepted_answer ? ', answered' : topic.closed ? ', closed' : '';
    const published = isoDate(topic.created_at ?? post.created_at);
    return [
      {
        title: clean(decodeEntities(topic.title), 200),
        url: `${base}/t/${topic.slug || 'topic'}/${topic.id}${post.post_number && post.post_number > 1 ? `/${post.post_number}` : ''}`,
        snippet: clean(`${replies} repl${replies === 1 ? 'y' : 'ies'}${state}. ${decodeEntities(post.blurb ?? '')}`, 500),
        source: site,
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function discourse(endpoint = 'https://discuss.python.org'): Engine {
  const base = endpoint.replace(/\/+$/, '');
  const host = new URL(base).hostname;
  const own = host === 'discuss.python.org';
  return newsEngine({
    id: own ? 'discourse' : `discourse-${host}`,
    name: own ? 'Python discussions (Discourse)' : `${host} (Discourse)`,
    family: `discourse:${host}`,
    gapMs: 1_500,
    kind: 'api',
    max: 10,
    request(req) {
      // Discourse refuses searches under three characters.
      if (req.query.trim().length < 3) return null;
      const q = [req.query];
      if (req.freshness) q.push(`after:${new Date(Date.now() - FRESHNESS_DAYS[req.freshness] * 86_400_000).toISOString().slice(0, 10)}`);
      const url = new URL(`${base}/search.json`);
      url.searchParams.set('q', q.join(' '));
      return { url: url.href, init: { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } } };
    },
    parse: (body) => parseDiscourse(body, base),
  });
}
