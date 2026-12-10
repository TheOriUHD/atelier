/** SourceHut's public project directory (sr.ht/projects): a results page, no API needed and no key. */
import { parseHTML } from 'linkedom';
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { devEngine, subject } from './dev-shared.ts';

export function parseSourceHut(html: string): Parsed {
  const { document } = parseHTML(html);
  const results: SearchResult[] = [];
  for (const event of document.querySelectorAll('.event-list .event')) {
    const links = event.querySelectorAll('h4 a');
    const project = links[links.length - 1]?.getAttribute('href');
    if (!project || !/^\/~[^/]+\/[^/]+\/?$/.test(project)) continue;
    const title = clean(event.querySelector('h4')?.textContent?.replace(/\s+/g, ''), 200);
    const tags = [...event.querySelectorAll('.tags a')].map((a) => clean(a.textContent, 40).replace(/^#/, '')).filter(Boolean);
    const about = clean(event.querySelector('p')?.textContent, 400);
    results.push({ title, url: `https://sr.ht${project}`, snippet: `${about}${tags.length ? ` (tags: ${tags.slice(0, 5).join(', ')})` : ''}`, source: 'SourceHut' });
  }
  return { results };
}

export function sourceHut(endpoint = 'https://sr.ht/projects'): Engine {
  return devEngine({
    id: 'sourcehut',
    name: 'SourceHut',
    family: 'sourcehut',
    gapMs: 3_000,
    kind: 'web',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('search', subject(req.query, 2));
      url.searchParams.set('sort', 'recently-updated');
      return { url: url.href };
    },
    parse: parseSourceHut,
  });
}
