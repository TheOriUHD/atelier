/**
 * Brave News through Brave Search's news results page: Brave's own news index, with the outlet and a relative time.
 * Same backend (and limit) as the Brave web page. The page has no date filter for news, so dated results outside a
 * freshness window are dropped here. The `country` and `useLocation` cookies are Brave's own region settings: they
 * keep the edition from following the address the request comes from.
 */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { canonicalUrl, clean, operators, unwrapUrl } from '../text.ts';
import { agoDate, blockedIfChallenge, newsEngine } from './news-shared.ts';

export function parseBraveNews(html: string, now = Date.now()): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('div.snippet[data-type="news"]')) {
    const a = el.querySelector('a.l1') ?? el.querySelector('a[href^="http"]');
    const url = unwrapUrl(a?.getAttribute('href'));
    if (!url || /(^|\.)brave\.com$/.test(new URL(url).hostname) || seen.has(canonicalUrl(url))) continue;
    seen.add(canonicalUrl(url));
    const title = clean(el.querySelector('.title')?.getAttribute('title') || el.querySelector('.title')?.textContent, 200);
    if (!title) continue;
    const outlet = clean(el.querySelector('.site-name-content span')?.textContent, 80);
    const published = agoDate(el.querySelector('.age-snippet')?.textContent ?? el.querySelector('.age-header span:last-child')?.textContent, now);
    results.push({
      title,
      url,
      snippet: clean(el.querySelector('.description')?.textContent, 500),
      ...(outlet ? { source: outlet } : {}),
      ...(published ? { published } : {}),
    });
  }
  if (!results.length && /captcha|verify you are human|unusual traffic/i.test(`${document.title} ${document.querySelector('body')?.textContent?.slice(0, 600) ?? ''}`)) {
    return { results, blocked: 'Brave asked for a challenge' };
  }
  return blockedIfChallenge('Brave News', results, html);
}

export function braveNews(endpoint = 'https://search.brave.com/news'): Engine {
  return newsEngine({
    id: 'brave-news',
    name: 'Brave News',
    family: 'brave',
    gapMs: 2_000,
    kind: 'web',
    filterFreshness: true,
    max: 12,
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('q', [req.query, operators(req.allowed, req.blocked)].filter(Boolean).join(' '));
      url.searchParams.set('source', 'web');
      return { url: url.href, init: { headers: { Cookie: 'country=us; useLocation=0; ui_lang=en-us; summarizer=0' } } };
    },
    parse: (body) => parseBraveNews(body),
  });
}
