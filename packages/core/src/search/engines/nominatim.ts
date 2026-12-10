/**
 * OpenStreetMap's Nominatim geocoder: places, addresses and landmarks by name. Its usage policy allows one request a
 * second at most, with a User-Agent that names the application, and no bulk use.
 */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { apiGet, json, outcome } from './science-shared.ts';

type Body = {
  osm_type?: string;
  osm_id?: number;
  lat?: string;
  lon?: string;
  category?: string;
  type?: string;
  name?: string;
  display_name?: string;
}[];

export function parseNominatim(body: string): Parsed {
  const data = json<Body | { error?: string }>(body);
  if (!Array.isArray(data)) return { results: [] };
  const results = data.flatMap((p): SearchResult[] => {
    if (!p.display_name || !p.osm_type || !p.osm_id || !/^(node|way|relation)$/.test(p.osm_type)) return [];
    const kind = [p.category, p.type]
      .filter((k) => k && k !== 'yes')
      .join(' / ')
      .replace(/_/g, ' ');
    const where = p.lat && p.lon ? `${Number(p.lat).toFixed(5)}, ${Number(p.lon).toFixed(5)}` : '';
    return [
      {
        title: clean(p.name || p.display_name.split(',')[0], 200),
        url: `https://www.openstreetmap.org/${p.osm_type}/${p.osm_id}`,
        snippet: clean([p.display_name, kind && `(${kind})`, where && `at ${where}`].filter(Boolean).join(' '), 500),
        source: 'OpenStreetMap',
      },
    ];
  });
  return { results };
}

export function nominatim(endpoint = 'https://nominatim.openstreetmap.org/search'): Engine {
  return {
    id: 'nominatim',
    name: 'OpenStreetMap',
    family: 'nominatim',
    gapMs: 1_100,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ q: req.query, format: 'jsonv2', limit: '6', 'accept-language': 'en' }))
        url.searchParams.set(k, v);
      const got = await apiGet(fetch, url.href, 'Nominatim', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseNominatim(got.body));
    },
  };
}
