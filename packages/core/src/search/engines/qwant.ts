/** Qwant's web results through the JSON API its own page uses. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, decodeEntities, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, withOperators } from './web-shared.ts';

interface QwantBody {
  status?: string;
  data?: {
    error_code?: number;
    message?: string[];
    result?: { items?: { mainline?: { type?: string; items?: { title?: unknown; url?: unknown; desc?: unknown }[] }[] } };
  };
  url?: string;
}

export function parseQwant(body: string): Parsed {
  let data: QwantBody;
  try {
    data = JSON.parse(body) as QwantBody;
  } catch {
    return /captcha|datadome/i.test(body) ? { results: [], blocked: 'Qwant asked for a captcha' } : { results: [] };
  }
  if (data.status !== 'success') {
    const code = data.data?.error_code;
    if (code === 24) return { results: [], blocked: 'Qwant is rate limiting this address' };
    if (data.url) return { results: [], blocked: 'Qwant asked for a captcha' };
    // Error 50 is what a refused address gets (with HTTP 403); other codes are reported as refusals too, with the code.
    return { results: [], blocked: `Qwant refused the request (error ${code ?? 'unknown'})` };
  }
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const row of data.data?.result?.items?.mainline ?? []) {
    if (row.type !== 'web') continue;
    for (const item of row.items ?? []) {
      const url = typeof item.url === 'string' ? unwrapUrl(item.url) : null;
      if (!url || seen.has(canonicalUrl(url))) continue;
      const title = clean(decodeEntities(String(item.title ?? '')), 200);
      if (!title) continue;
      seen.add(canonicalUrl(url));
      results.push({ title, url, snippet: clean(decodeEntities(String(item.desc ?? '')), 500) });
    }
  }
  return { results };
}

export function qwant(endpoint = 'https://api.qwant.com/v3/search/web'): Engine {
  return {
    id: 'qwant',
    name: 'Qwant',
    family: 'qwant',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ t: 'web', q: withOperators(req), count: '10', locale: 'en_US', offset: '0', device: 'desktop', safesearch: '0' })) url.searchParams.set(k, v);
      const headers = { ...BROWSER_HEADERS, Accept: 'application/json, text/plain, */*', Origin: 'https://www.qwant.com', Referer: 'https://www.qwant.com/' };
      const got = await page(fetch, url.href, { headers }, signal);
      // Qwant explains its refusals in the JSON body, with HTTP 403 or 429: read the body before the status.
      if (!('failed' in got) && got.status >= 400 && got.body.trimStart().startsWith('{')) {
        const parsed = parseQwant(got.body);
        if (parsed.blocked) return { outcome: 'blocked', reason: parsed.blocked };
      }
      return finish('Qwant', got, parseQwant);
    },
  };
}
