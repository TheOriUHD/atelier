/**
 * English Wikinews through the MediaWiki search API. Wikinews is mostly an archive now (the newest articles found in
 * December 2026 were from May 2026), so it serves background on past events rather than today's news. The search
 * timestamp is the last edit, not the publication: it only rules out articles older than a freshness window.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, isoDate } from '../text.ts';
import { newsEngine, readJson, stripTags, windowStart } from './news-shared.ts';

interface Body {
  query?: { search?: { ns?: number; title?: string; snippet?: string; timestamp?: string }[] };
  error?: { code?: string; info?: string };
}

export function parseWikinews(body: string, origin = 'https://en.wikinews.org', since?: Date): Parsed {
  const json = readJson<Body>(body);
  if (json?.error?.code === 'ratelimited') return { results: [], blocked: 'Wikinews asked for a pause' };
  const results = (json?.query?.search ?? []).flatMap((hit): SearchResult[] => {
    if (!hit.title || (hit.ns ?? 0) !== 0) return [];
    const edited = isoDate(hit.timestamp);
    if (since && edited && Date.parse(edited) < since.getTime()) return [];
    return [
      {
        title: clean(hit.title, 200),
        url: `${origin}/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`,
        snippet: stripTags(hit.snippet, 400),
        source: 'Wikinews',
      },
    ];
  });
  return { results };
}

export function wikinews(endpoint = 'https://en.wikinews.org/w/api.php'): Engine {
  const origin = new URL(endpoint).origin;
  return newsEngine({
    id: 'wikinews',
    name: 'Wikinews',
    family: 'wikimedia',
    gapMs: 1_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      const params: Record<string, string> = { action: 'query', list: 'search', srsearch: req.query, srlimit: '8', srprop: 'snippet|timestamp', format: 'json', formatversion: '2' };
      // Newest first when a window is asked for; otherwise MediaWiki's relevance.
      if (req.freshness) params.srsort = 'create_timestamp_desc';
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      return { url: url.href };
    },
    parse: (body, req) => parseWikinews(body, origin, req.freshness ? windowStart(req.freshness) : undefined),
  });
}
