/** Dogpile (System1's metasearch) through the JSON API its page uses, with the short-lived token that page fetches. */
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, decodeEntities, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { challengeText, finish, withOperators } from './web-shared.ts';

/** Dogpile's tokens live five minutes; one is used for four. */
const TOKEN_MS = 240_000;
const strip = (html: unknown) => (typeof html === 'string' ? decodeEntities(html.replace(/<[^>]*>/g, '')) : '');

export function parseDogpile(body: string): Parsed {
  let data: { results?: Record<string, unknown>[] };
  try {
    data = JSON.parse(body);
  } catch {
    return challengeText(body.slice(0, 4000)) || /request could not be satisfied/i.test(body) ? { results: [], blocked: 'Dogpile refused the request' } : { results: [] };
  }
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const item of data.results ?? []) {
    const url = typeof item.clickUrl === 'string' ? unwrapUrl(item.clickUrl) : null;
    if (!url || seen.has(canonicalUrl(url))) continue;
    const title = clean(strip(item.title), 200);
    if (!title) continue;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet: clean(strip(item.description), 500) });
  }
  return { results };
}

export function dogpile(base = 'https://www.dogpile.com'): Engine {
  let token: { value: string; at: number } | null = null;
  return {
    id: 'dogpile',
    name: 'Dogpile',
    family: 'dogpile',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const headers = { ...BROWSER_HEADERS, Origin: base, 'Sec-Fetch-Mode': 'cors', Cookie: 'dp_api_token=1' };
      if (!token || Date.now() - token.at > TOKEN_MS) {
        const got = await page(fetch, `${base}/api/token/refresh`, { method: 'POST', headers }, signal);
        if ('failed' in got) return got.failed;
        if (got.status >= 400) return finish('Dogpile', got, parseDogpile);
        let value: unknown;
        try {
          value = (JSON.parse(got.body) as { token?: unknown }).token;
        } catch {
          value = null;
        }
        if (typeof value !== 'string' || !value) return { outcome: 'error', reason: 'Dogpile sent no search token' };
        token = { value, at: Date.now() };
      }
      const got = await page(
        fetch,
        `${base}/api/search`,
        { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json', 'x-dogpile-token': token.value }, body: JSON.stringify({ q: withOperators(req), qadf: 'none', page: 1 }) },
        signal,
      );
      if (!('failed' in got) && got.status === 401) token = null;
      return finish('Dogpile', got, parseDogpile);
    },
  };
}
