/**
 * YouTube's results page (no API key): videos with the channel, length, views and a relative upload time, read from
 * the data the page embeds (`ytInitialData`). No consent cookie is sent; a consent wall or Google's "unusual traffic"
 * page is a block. The `sp` filter asks YouTube for an upload window.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { agoDate, blockedIfChallenge, newsEngine, readJson } from './news-shared.ts';

/** YouTube's upload-date filters (`sp`), as its own filter menu sets them. */
const SP = { day: 'EgIIAg==', week: 'EgIIAw==', month: 'EgIIBA==', year: 'EgIIBQ==' } as const;

interface Text {
  simpleText?: string;
  runs?: { text?: string }[];
}
interface Video {
  videoId?: string;
  title?: Text;
  ownerText?: Text;
  publishedTimeText?: Text;
  lengthText?: Text;
  viewCountText?: Text;
  descriptionSnippet?: Text;
  detailedMetadataSnippets?: { snippetText?: Text }[];
}

const text = (t: Text | undefined): string => t?.simpleText ?? (t?.runs ?? []).map((r) => r.text ?? '').join('');

/** The JSON object after `ytInitialData = `, up to the end of its script. */
function initialData(html: string): unknown {
  const at = html.search(/ytInitialData\s*=\s*\{/);
  if (at < 0) return null;
  const start = html.indexOf('{', at);
  const end = html.indexOf(';</script>', start);
  return end > start ? readJson(html.slice(start, end)) : null;
}

/** Every videoRenderer in the page's data, in order (shelves and sections nest them at varying depths). */
function videos(node: unknown, out: Video[] = []): Video[] {
  if (Array.isArray(node)) for (const n of node) videos(n, out);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'videoRenderer') out.push(v as Video);
      else if (k !== 'shelfRenderer' && k !== 'reelShelfRenderer') videos(v, out);
    }
  }
  return out;
}

export function parseYouTube(html: string, now = Date.now()): Parsed {
  const data = initialData(html);
  const results = data
    ? videos(data).flatMap((v): SearchResult[] => {
        const title = clean(text(v.title), 200);
        if (!v.videoId || !/^[\w-]{6,20}$/.test(v.videoId) || !title) return [];
        const channel = clean(text(v.ownerText), 80);
        const meta = [text(v.lengthText) && `Video, ${text(v.lengthText)}`, text(v.viewCountText)].filter(Boolean).join(', ');
        const description = text(v.detailedMetadataSnippets?.[0]?.snippetText) || text(v.descriptionSnippet);
        const published = agoDate(text(v.publishedTimeText), now);
        return [
          {
            title,
            url: `https://www.youtube.com/watch?v=${v.videoId}`,
            snippet: clean(`${meta}${meta ? '. ' : ''}${description}`, 500),
            source: channel ? `YouTube, ${channel}` : 'YouTube',
            ...(published ? { published } : {}),
          },
        ];
      })
    : [];
  return blockedIfChallenge('YouTube', results, html);
}

export function youtube(endpoint = 'https://www.youtube.com/results'): Engine {
  return newsEngine({
    id: 'youtube',
    name: 'YouTube',
    family: 'youtube',
    gapMs: 2_000,
    kind: 'web',
    max: 10,
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('search_query', req.query);
      if (req.freshness) url.searchParams.set('sp', SP[req.freshness]);
      return { url: url.href };
    },
    parse: (body) => parseYouTube(body),
  });
}
