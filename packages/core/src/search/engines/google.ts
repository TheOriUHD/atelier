/**
 * Google's results page, as SearXNG asks for it: the EU cookie banner answered with the consent cookie
 * (`CONSENT=YES+`), English interface, any language, UTF-8. Google wants JavaScript from most automated requests
 * (since 2025); that page, and its "sorry" page, count as a block and the engine waits its turn like any other. Nothing
 * here dresses the request up as another device.
 */
import { parseHTML } from 'linkedom';
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, operators } from '../text.ts';
import { BROWSER_HEADERS, limited, page } from './common.ts';

const TBS = { day: 'qdr:d', week: 'qdr:w', month: 'qdr:m', year: 'qdr:y' } as const;

/** Google's own links carry the target in `q` (`/url?q=https://…`). */
export function unwrapGoogle(href: string | null | undefined): string | null {
  if (!href) return null;
  const parsed = URL.parse(href, 'https://www.google.com');
  if (!parsed) return null;
  if (parsed.hostname.endsWith('google.com') && parsed.pathname === '/url') {
    const target = parsed.searchParams.get('q') ?? parsed.searchParams.get('url');
    return target && /^https?:\/\//.test(target) ? target : null;
  }
  return /^https?:$/.test(parsed.protocol) && !/(^|\.)google\.[a-z.]+$/.test(parsed.hostname) ? parsed.href : null;
}

export function parseGoogle(html: string): Parsed {
  if (html.length < 2_000 && html.includes('/sorry/')) return { results: [], blocked: 'Google asked for a challenge' };
  const { document } = parseHTML(html.replace(/^\s*<\?xml[^>]*\?>/, ''));
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  const add = (href: string | null | undefined, title: string, snippet: string) => {
    const url = unwrapGoogle(href);
    if (!url || !title || seen.has(canonicalUrl(url))) return;
    seen.add(canonicalUrl(url));
    results.push({ title, url, snippet });
  };
  // The basic results page: one card per result.
  for (const card of document.querySelectorAll('div.zMzFAb')) {
    const a = card.querySelector('a.fuLhoc');
    if (!a) continue;
    add(a.getAttribute('href'), clean(card.querySelector('span.CVA68e')?.textContent, 200), clean(card.querySelector('span.FrIlee span.fYyStc:not(.YVIcad)')?.textContent, 500));
  }
  // The full page: a heading inside the result's link.
  if (!results.length) {
    for (const h3 of document.querySelectorAll('a h3')) {
      const a = h3.closest('a');
      const block = a?.closest('div.g, div.MjjYud, div[data-hveid]');
      const snippet = block?.querySelector('div.VwiC3b, div[data-sncf], span.aCOpRe')?.textContent;
      add(a?.getAttribute('href'), clean(h3.textContent, 200), clean(snippet, 500));
    }
  }
  if (!results.length) {
    const text = `${document.title} ${document.querySelector('body')?.textContent?.slice(0, 1_500) ?? ''}`;
    if (/enablejs|enable javascript|unusual traffic|not a robot|\/sorry\//i.test(`${text} ${html.slice(0, 4_000)}`)) return { results, blocked: 'Google wants JavaScript or a challenge' };
  }
  return { results };
}

export function google(endpoint = 'https://www.google.com/search'): Engine {
  return {
    id: 'google',
    name: 'Google',
    family: 'google',
    gapMs: 3_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const url = new URL(endpoint);
      url.searchParams.set('q', [req.query, operators(req.allowed, req.blocked)].filter(Boolean).join(' '));
      url.searchParams.set('hl', 'en');
      url.searchParams.set('lr', '');
      url.searchParams.set('ie', 'utf8');
      url.searchParams.set('oe', 'utf8');
      url.searchParams.set('filter', '0');
      if (req.freshness) url.searchParams.set('tbs', TBS[req.freshness]);
      const got = await page(fetch, url.href, { headers: { ...BROWSER_HEADERS, Accept: '*/*', Cookie: 'CONSENT=YES+' }, redirect: 'manual' }, signal);
      if ('failed' in got) return got.failed;
      // A redirect is the "sorry" page or the consent page: not results.
      if (got.status >= 300 && got.status < 400) return { outcome: 'blocked', reason: `Google redirected to ${got.headers.get('location')?.split('?')[0] ?? 'another page'}` };
      if (limited(got.status)) return { outcome: 'blocked', reason: `Google answered HTTP ${got.status}` };
      if (got.status >= 400) return { outcome: 'error', reason: `Google answered HTTP ${got.status}` };
      const parsed = parseGoogle(got.body);
      if (parsed.blocked) return { outcome: 'blocked', reason: parsed.blocked };
      return parsed.results.length ? { outcome: 'ok', results: parsed.results } : { outcome: 'empty' };
    },
  };
}
