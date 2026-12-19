import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean, unwrapUrl } from '../text.ts';
import { BROWSER_HEADERS, page } from './common.ts';
import { challengeText, finish, pageHead, withOperators } from './web-shared.ts';

export function parseTiger(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  for (const link of document.querySelectorAll('#mainContainer table tr a.weblink')) {
    const url = unwrapUrl(link.getAttribute('href'));
    const title = clean(link.textContent, 200);
    if (url && title) results.push({ url, title, snippet: clean(link.closest('tr')?.querySelector('.webbodynopic')?.textContent, 500) });
  }
  if (!results.length && (document.querySelector('input[name="txtM"], form[action*="checkCode"]') || challengeText(pageHead(document)))) {
    return { results, blocked: 'Tiger asked for human verification' };
  }
  return { results };
}

export function tiger(endpoint = 'https://tiger.ch/Websuche'): Engine {
  return {
    id: 'tiger', name: 'Tiger', family: 'tiger', gapMs: 3_000, kind: 'web',
    async search(req, fetch, signal) {
      const url = new URL(endpoint);
      url.searchParams.set('w', withOperators(req));
      url.searchParams.set('page', '1');
      const got = await page(fetch, url.href, { headers: BROWSER_HEADERS, redirect: 'manual' }, signal);
      if (!('failed' in got) && got.status >= 300 && got.status < 400 && /checkCode\.aspx/i.test(got.headers.get('location') ?? '')) {
        return { outcome: 'blocked', reason: 'Tiger redirected to human verification' };
      }
      return finish('Tiger', got, parseTiger);
    },
  };
}
