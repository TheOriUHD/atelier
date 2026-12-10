/**
 * Yahoo News search through its results page (English, US edition): stories from many outlets with the outlet and a
 * relative time. Links go through Yahoo's redirect (`…/RU=<url>/RK=…`); the story's own URL is taken from it.
 * Yahoo has no date filter on this page, so dated results outside a freshness window are dropped here.
 */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { canonicalUrl, clean, operators, unwrapUrl } from '../text.ts';
import { agoDate, blockedIfChallenge, newsEngine } from './news-shared.ts';

/** The story behind a Yahoo redirect link, or the link itself when it is direct. */
export function yahooTarget(href: string | null | undefined): string | null {
  if (!href) return null;
  const ru = href.indexOf('/RU=');
  if (ru >= 0) {
    const rest = href.slice(ru + 4);
    const end = rest.search(/\/R[KS]=/);
    try {
      return unwrapUrl(decodeURIComponent(end >= 0 ? rest.slice(0, end) : rest));
    } catch {
      return null;
    }
  }
  return unwrapUrl(href);
}

export function parseYahooNews(html: string, now = Date.now()): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const li of document.querySelectorAll('ol.searchCenterMiddle li, div.NewsArticle')) {
    const a = li.querySelector('h4 a') ?? li.querySelector('h3 a');
    const url = yahooTarget(a?.getAttribute('href'));
    if (!a || !url || /(^|\.)yahoo\.com$/.test(new URL(url).hostname) || seen.has(canonicalUrl(url))) continue;
    seen.add(canonicalUrl(url));
    const title = clean(a.textContent, 200);
    if (!title) continue;
    const outlet = clean(li.querySelector('.s-source')?.textContent, 80);
    const published = agoDate(li.querySelector('.s-time')?.textContent?.replace(/^[\s·•]+/, ''), now);
    results.push({
      title,
      url,
      snippet: clean(li.querySelector('p')?.textContent, 500),
      ...(outlet ? { source: outlet } : {}),
      ...(published ? { published } : {}),
    });
  }
  return blockedIfChallenge('Yahoo News', results, html);
}

export function yahooNews(endpoint = 'https://news.search.yahoo.com/search'): Engine {
  return newsEngine({
    id: 'yahoo-news',
    name: 'Yahoo News',
    family: 'yahoo',
    gapMs: 2_000,
    kind: 'web',
    filterFreshness: true,
    max: 12,
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('p', [req.query, operators(req.allowed, req.blocked)].filter(Boolean).join(' '));
      return { url: url.href };
    },
    parse: (body) => parseYahooNews(body),
  });
}
