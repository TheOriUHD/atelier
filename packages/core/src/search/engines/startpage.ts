/**
 * Startpage (Google's results, served by Startpage) through its results page. A search takes the `sc` value from the
 * home page's search form, as the form itself would send it, then posts the form. Startpage's Anubis proof-of-work page
 * and its captcha are reported as blocks, never solved.
 */
import { parseHTML } from 'linkedom';
import type { Attempt, Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { canonicalUrl, clean, decodeEntities, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { finish, withOperators } from './web-shared.ts';

const WITH_DATE = { day: 'd', week: 'w', month: 'm', year: 'y' } as const;
const SC_MS = 3_600_000;
const BLOCK = /id="anubis_challenge"|\/sp\/captcha/;

/** The JSON Startpage hands its page app, between `AppSerpWeb, {` and `}})`. */
function serpJson(html: string): unknown {
  const marker = 'React.createElement(UIStartpage.AppSerpWeb, {';
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const end = html.indexOf('}})', start);
  if (end < 0) return null;
  return JSON.parse(`{${html.slice(start + marker.length, end)}}}`);
}

const text = (html: unknown) => (typeof html === 'string' ? decodeEntities(html.replace(/<[^>]*>/g, '')) : '');

export function parseStartpage(html: string): Parsed {
  if (BLOCK.test(html)) return { results: [], blocked: 'Startpage asked for a challenge' };
  const data = serpJson(html) as { render?: { presenter?: { regions?: { mainline?: { display_type?: string; results?: Record<string, unknown>[] }[] } } } } | null;
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const block of data?.render?.presenter?.regions?.mainline ?? []) {
    if (!block.display_type?.startsWith('web')) continue;
    for (const item of block.results ?? []) {
      const url = typeof item.clickUrl === 'string' ? unwrapUrl(item.clickUrl) : null;
      if (!url || seen.has(canonicalUrl(url))) continue;
      const title = clean(text(item.title), 200);
      if (!title) continue;
      seen.add(canonicalUrl(url));
      // A dated result's description starts "12 Mar 2026 ... "; the date stays in the snippet, which is plain text.
      results.push({ title, url, snippet: clean(text(item.description), 500) });
    }
  }
  return { results };
}

/** The `sc` value of Startpage's search form, or a block when the home page is a challenge. */
export function startpageSc(html: string): { sc: string } | { blocked: string } | null {
  if (BLOCK.test(html)) return { blocked: 'Startpage asked for a challenge' };
  const { document } = parseHTML(html);
  const sc = document.querySelector('form#search input[name="sc"]')?.getAttribute('value') ?? document.querySelector('input[name="sc"]')?.getAttribute('value');
  return sc ? { sc } : null;
}

/** Startpage's preferences cookie: English, any region, no family filter, form posts. */
const PREFERENCES = [
  ['date_time', 'world'],
  ['disable_family_filter', '1'],
  ['disable_open_in_new_window', '0'],
  ['enable_post_method', '1'],
  ['enable_proxy_safety_suggest', '1'],
  ['enable_stay_control', '1'],
  ['instant_answers', '1'],
  ['lang_homepage', 's/device/en/'],
  ['num_of_results', '10'],
  ['suggestions', '1'],
  ['wt_unit', 'celsius'],
  ['language', 'english'],
  ['language_ui', 'english'],
]
  .map(([k, v]) => `${k}EEE${v}`)
  .join('N1N');

export function startpage(base = 'https://www.startpage.com'): Engine {
  let sc: { value: string; at: number } | null = null;
  return {
    id: 'startpage',
    name: 'Startpage',
    family: 'startpage',
    gapMs: 4_000,
    kind: 'web',
    async search(req: SearchRequest, fetch, signal): Promise<Attempt> {
      const headers = { ...BROWSER_HEADERS, Origin: base, Referer: `${base}/` };
      if (!sc || Date.now() - sc.at > SC_MS) {
        const home = await page(fetch, `${base}/`, { headers: BROWSER_HEADERS }, signal);
        if ('failed' in home) return home.failed;
        if (home.status >= 400) return finish('Startpage', home, () => ({ results: [] }));
        const found = startpageSc(home.body);
        if (!found) return { outcome: 'blocked', reason: 'Startpage sent no search form' };
        if ('blocked' in found) return { outcome: 'blocked', reason: found.blocked };
        sc = { value: found.sc, at: Date.now() };
      }
      const form = new URLSearchParams({
        query: withOperators(req),
        cat: 'web',
        t: 'device',
        sc: sc.value,
        with_date: req.freshness ? WITH_DATE[req.freshness] : '',
        abd: '1',
        abe: '1',
        qsr: 'all',
        qadf: 'none',
        language: 'english',
        lui: 'english',
        segment: 'startpage.udog',
      });
      const got = await page(
        fetch,
        `${base}/sp/search`,
        { method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `preferences=${PREFERENCES}` }, body: form.toString(), redirect: 'manual' },
        signal,
      );
      if (!('failed' in got) && got.status >= 300 && got.status < 400) {
        sc = null;
        return { outcome: 'blocked', reason: `Startpage redirected the search (HTTP ${got.status})` };
      }
      const attempt = finish('Startpage', got, parseStartpage);
      // A stale form value earns a challenge too: the next search fetches a fresh one.
      if (attempt.outcome === 'blocked') sc = null;
      return attempt;
    },
  };
}
