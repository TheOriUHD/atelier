/**
 * SepiaSearch, Framasoft's search across PeerTube instances: videos from the federated, self-hosted video network,
 * with the channel, length and upload date. It takes a start date, so freshness is asked of it directly.
 */
import type { Engine, Parsed, SearchResult } from '../types.ts';
import { FRESHNESS_DAYS, clean, isoDate } from '../text.ts';
import { newsEngine, readJson } from './news-shared.ts';

interface Body {
  data?: {
    name?: string;
    url?: string;
    truncatedDescription?: string | null;
    description?: string | null;
    publishedAt?: string;
    duration?: number;
    views?: number;
    nsfw?: boolean;
    channel?: { displayName?: string; host?: string };
  }[];
  error?: string;
}

function length(seconds: number | undefined): string {
  if (!seconds) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function parseSepiaSearch(body: string): Parsed {
  const json = readJson<Body>(body);
  const results = (json?.data ?? []).flatMap((video): SearchResult[] => {
    if (!video.name || !video.url || !/^https?:\/\//.test(video.url) || video.nsfw) return [];
    const published = isoDate(video.publishedAt);
    const meta = [length(video.duration) && `Video, ${length(video.duration)}`, video.views !== undefined && `${video.views} views`].filter(Boolean).join(', ');
    const channel = video.channel?.displayName ? `PeerTube, ${video.channel.displayName}${video.channel.host ? `@${video.channel.host}` : ''}` : 'PeerTube';
    return [
      {
        title: clean(video.name, 200),
        url: video.url,
        snippet: clean(`${meta}. ${video.truncatedDescription ?? video.description ?? ''}`, 500),
        source: channel,
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function sepiaSearch(endpoint = 'https://sepiasearch.org/api/v1/search/videos'): Engine {
  return newsEngine({
    id: 'sepiasearch',
    name: 'SepiaSearch (PeerTube)',
    family: 'sepiasearch',
    gapMs: 1_500,
    kind: 'api',
    request(req) {
      const url = new URL(endpoint);
      url.searchParams.set('search', req.query);
      url.searchParams.set('start', '0');
      url.searchParams.set('count', '10');
      url.searchParams.set('sort', '-match');
      url.searchParams.set('nsfw', 'false');
      if (req.freshness) url.searchParams.set('startDate', new Date(Date.now() - FRESHNESS_DAYS[req.freshness] * 86_400_000).toISOString().slice(0, 10));
      return { url: url.href };
    },
    parse: parseSepiaSearch,
  });
}
