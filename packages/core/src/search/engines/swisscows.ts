import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, unwrapUrl } from '../text.ts';
import { newsEngine, stripTags } from './news-shared.ts';
import { withOperators } from './web-shared.ts';

export function parseSwisscows(body: string): Parsed {
  const results: SearchResult[] = [];
  try {
    let data = JSON.parse(body);
    if (typeof data?.payload === 'string') {
      const encoded = data.payload.split('.')[1];
      data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    }
    if (!Array.isArray(data?.items)) return { results, blocked: 'Swisscows returned no result list' };
    for (const item of data.items) {
      if (item?.type !== 'WebPage' || typeof item.url !== 'string' || typeof item.name !== 'string') continue;
      const url = unwrapUrl(item.url);
      const title = clean(item.name, 200);
      if (url && title) results.push({ url, title, snippet: typeof item.description === 'string' ? stripTags(item.description) : '' });
    }
    return { results };
  } catch {
    return { results: [], blocked: 'Swisscows did not return a readable result page' };
  }
}

export function swisscows(endpoint = 'https://api.swisscows.com/v5/web/search'): Engine {
  return newsEngine({
    id: 'swisscows',
    name: 'Swisscows',
    family: 'swisscows',
    gapMs: 3_000,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      const range = req.freshness;
      url.searchParams.set('query', withOperators(req));
      url.searchParams.set('locale', 'en-US');
      url.searchParams.set('itemsCount', '20');
      url.searchParams.set('offset', '0');
      url.searchParams.set('freshness', range ? range.charAt(0).toUpperCase() + range.slice(1) : 'All');
      url.searchParams.set('spellcheck', 'true');
      return { url: url.href };
    },
    parse: parseSwisscows,
  });
}
