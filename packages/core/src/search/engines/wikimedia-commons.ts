/** Wikimedia Commons' file search (keyless): freely licensed pictures, audio and video, with author, licence and description. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import {
  apiGet,
  dayIso,
  joinParts,
  json,
  outcome,
  plain,
  WIKIMEDIA_FAMILY,
  WIKIMEDIA_GAP_MS,
} from './science-shared.ts';

interface Meta {
  value?: string;
}

interface Body {
  query?: {
    pages?: {
      title?: string;
      index?: number;
      imageinfo?: {
        url?: string;
        descriptionurl?: string;
        mime?: string;
        width?: number;
        height?: number;
        extmetadata?: { ImageDescription?: Meta; DateTimeOriginal?: Meta; Artist?: Meta; LicenseShortName?: Meta };
      }[];
    }[];
  };
  error?: { code?: string };
}

export function parseWikimediaCommons(body: string): Parsed {
  const data = json<Body>(body);
  if (data?.error?.code === 'ratelimited') return { results: [], blocked: 'Wikimedia Commons asked for a pause' };
  const pages = [...(data?.query?.pages ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const results = pages.flatMap((p): SearchResult[] => {
    const info = p.imageinfo?.[0];
    if (!p.title || !info?.descriptionurl?.startsWith('https://')) return [];
    const meta = info.extmetadata ?? {};
    const size = info.width && info.height ? `${info.width}×${info.height}` : '';
    const published = dayIso(plain(meta.DateTimeOriginal?.value, 40));
    return [
      {
        title: clean(p.title.replace(/^File:/, ''), 200),
        url: info.descriptionurl,
        snippet: clean(
          joinParts(
            plain(meta.ImageDescription?.value, 300),
            [info.mime, size].filter(Boolean).join(' '),
            meta.Artist?.value ? `by ${plain(meta.Artist.value, 80)}` : '',
            plain(meta.LicenseShortName?.value, 40),
          ),
          500,
        ),
        source: 'Wikimedia Commons',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function wikimediaCommons(endpoint = 'https://commons.wikimedia.org/w/api.php'): Engine {
  return {
    id: 'wikimedia-commons',
    name: 'Wikimedia Commons',
    family: WIKIMEDIA_FAMILY,
    gapMs: WIKIMEDIA_GAP_MS,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({
        action: 'query',
        generator: 'search',
        gsrsearch: req.query,
        gsrnamespace: '6',
        gsrlimit: '8',
        prop: 'imageinfo',
        iiprop: 'url|size|mime|extmetadata',
        iiextmetadatafilter: 'ImageDescription|DateTimeOriginal|Artist|LicenseShortName',
        format: 'json',
        formatversion: '2',
      }))
        url.searchParams.set(k, v);
      const got = await apiGet(fetch, url.href, 'Wikimedia Commons', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseWikimediaCommons(got.body));
    },
  };
}
