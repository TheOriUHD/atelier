/**
 * What is known of a video on YouTube without an account: its title, channel and picture (its public embed service), and
 * the chapters its description lists, so a card opens it at the right minute rather than at one the model guessed.
 */
import { apiGet, json } from '../search/engines/science-shared.ts';
import type { Fetcher } from '../search/types.ts';

export interface Video {
  url: string;
  title: string;
  channel?: string;
  image?: string;
  chapters: { at: number; name: string }[];
}

export function videoId(address: string): string | null {
  const url = URL.parse(address.trim());
  if (!url) return null;
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const id = host === 'youtu.be' ? url.pathname.slice(1) : host === 'youtube.com' ? (url.searchParams.get('v') ?? /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname)?.[1]) : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

/** "(1:05:20) Loops", "05:20 - Loops" and "Loops 5:20" lines of a description. YouTube's own rule: they start at 0:00. */
export function chaptersOf(description: string): Video['chapters'] {
  const found = description.split('\n').flatMap((line) => {
    const m = /(?:^|[\s([])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=$|[\s)\]:.-])/.exec(line);
    if (!m) return [];
    const at = m[1]!.split(':').reduce((n, part) => n * 60 + Number(part), 0);
    const name = line.replace(m[1]!, ' ').replace(/[()[\]\p{Extended_Pictographic}\uFE0F•]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—:|.]+|[\s\-–—:|.]+$/g, '').slice(0, 120);
    return name ? [{ at, name }] : [];
  });
  return found.length >= 2 && found.every((c, i) => i === 0 || c.at >= found[i - 1]!.at) ? found : [];
}

/** The chapter that shares the most words with what is looked for; null when none shares any. */
export function chapterFor(chapters: Video['chapters'], wanted: string): Video['chapters'][number] | null {
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  const want = words(wanted);
  let best: Video['chapters'][number] | null = null;
  let score = 0;
  for (const c of chapters) {
    const hits = [...words(c.name)].filter((w) => want.has(w)).length;
    if (hits > score) [best, score] = [c, hits];
  }
  return best;
}

/** Null when YouTube has no such video (or it can't be shown elsewhere). */
export async function findVideo(fetch: Fetcher, address: string, signal: AbortSignal): Promise<Video | null> {
  const id = videoId(address);
  if (!id) return null;
  const url = `https://www.youtube.com/watch?v=${id}`;
  const [about, page] = await Promise.all([
    apiGet(fetch, `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, 'YouTube', signal),
    apiGet(fetch, `${url}&hl=en`, 'YouTube', signal, 'text/html'),
  ]);
  const facts = 'body' in about ? json<{ title?: string; author_name?: string; thumbnail_url?: string }>(about.body) : undefined;
  if (!facts?.title) return null;
  const description = 'body' in page ? /"shortDescription":("(?:[^"\\]|\\.)*")/.exec(page.body)?.[1] : undefined;
  return { url, title: facts.title, ...(facts.author_name ? { channel: facts.author_name } : {}), ...(facts.thumbnail_url ? { image: facts.thumbnail_url } : {}), chapters: description ? chaptersOf(json<string>(description) ?? '') : [] };
}
