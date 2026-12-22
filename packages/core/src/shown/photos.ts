/**
 * Photos for a conversation's cards, by what they should show. Bing's image page first (its thumbnails are small and
 * always there, where the original may refuse a visitor), then the picture of the Wikipedia article about the thing,
 * Wikimedia Commons and Openverse, which hold freely licensed pictures and ask for no key. A search provider someone set up is asked alone, like for web searches. Every
 * engine is asked for family-friendly results.
 */
import { parseHTML } from 'linkedom';
import type { CustomConfig } from '../search/engines/custom.ts';
import { BROWSER_HEADERS, limited, page } from '../search/engines/common.ts';
import { apiGet, json } from '../search/engines/science-shared.ts';
import { systemClock } from '../search/limiter.ts';
import { clean, decodeEntities } from '../search/text.ts';
import type { Attempt, Fetcher } from '../search/types.ts';

/** A photo an engine found: where its pixels are, and the page it is on. */
export interface PhotoHit {
  image: string;
  title: string;
  url: string;
}

export type PhotoAttempt = { outcome: 'ok'; hits: PhotoHit[] } | Exclude<Attempt, { outcome: 'ok' }>;

export interface PhotoEngine {
  id: string;
  family: string;
  gapMs: number;
  kind: 'web' | 'api';
  search(query: string, fetch: Fetcher, signal: AbortSignal): Promise<PhotoAttempt>;
}

const web = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\//i.test(url);
/** A usable hit, or none. Bing marks matched words with private-use characters, which come out of the title. */
const hit = (image: unknown, title: unknown, url: unknown): PhotoHit[] =>
  web(image) && web(url) ? [{ image, url, title: clean(decodeEntities(String(title ?? '').replace(/[\uE000\uE001]/g, '')), 160) }] : [];
const settled = (hits: PhotoHit[]): PhotoAttempt => (hits.length ? { outcome: 'ok', hits } : { outcome: 'empty' });

const words = (text: string) => text.toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Bing's image page: each result carries its facts as JSON in the `m` attribute of its link. */
export function parseBingImages(html: string): { hits: PhotoHit[]; blocked?: string } {
  const { document } = parseHTML(html);
  if (document.querySelector('#b_captcha, .captcha, #captcha')) return { hits: [], blocked: 'Bing asked for a challenge' };
  const hits = [...document.querySelectorAll('a.iusc[m]')].flatMap((a) => {
    const m = json<{ turl?: string; purl?: string; t?: string }>(a.getAttribute('m') ?? '');
    return m ? hit(m.turl, m.t, m.purl) : [];
  });
  return { hits };
}

/** Whether anything about a photo has to do with what was asked: Bing sometimes answers a query with another one's pictures. */
export function related(query: string, hit: PhotoHit): boolean {
  const flat = words(`${hit.title} ${URL.parse(hit.url)?.pathname ?? ''}`).join('');
  return words(query).some((w) => w.length > 2 && flat.includes(w));
}

export const bingImages: PhotoEngine = {
  id: 'bing-images',
  family: 'bing-images',
  gapMs: 1_200,
  kind: 'web',
  async search(query, fetch, signal) {
    const url = new URL('https://www.bing.com/images/search');
    url.searchParams.set('q', query);
    url.searchParams.set('adlt', 'strict');
    const got = await page(fetch, url.href, { headers: BROWSER_HEADERS }, signal);
    if ('failed' in got) return got.failed as PhotoAttempt;
    if (limited(got.status)) return { outcome: 'blocked', reason: `Bing answered HTTP ${got.status}` };
    if (got.status >= 400) return { outcome: 'error', reason: `Bing answered HTTP ${got.status}` };
    const { hits, blocked } = parseBingImages(got.body);
    if (blocked) return { outcome: 'blocked', reason: blocked };
    const fitting = hits.filter((h) => related(query, h));
    // Mostly strangers: the rest is chance.
    return settled(fitting.length * 2 >= hits.length ? fitting : []);
  },
};

/** The libraries match every word against titles: words that only say "a picture" would find nothing. */
const FILLER = /\b(photos?|pictures?|images?|pics?|product|high quality|hd)\b/gi;
const subject = (query: string): string => query.replace(FILLER, ' ').replace(/\s+/g, ' ').trim() || query;

export function parseWikipedia(body: string): PhotoHit[] {
  const data = json<{ query?: { pages?: { title?: string; missing?: boolean; fullurl?: string; thumbnail?: { source?: string }; pageprops?: { disambiguation?: string } }[] } }>(body);
  return (data?.query?.pages ?? []).flatMap((p) => (p.missing || p.pageprops?.disambiguation !== undefined ? [] : hit(p.thumbnail?.source, p.title, p.fullurl)));
}

/** The one picture an article opens with, when there is an article of just that name. */
export const wikipediaPhoto: PhotoEngine = {
  id: 'wikipedia-photo',
  family: 'wikimedia',
  gapMs: 300,
  kind: 'api',
  async search(query, fetch, signal) {
    const url = new URL('https://en.wikipedia.org/w/api.php');
    for (const [k, v] of Object.entries({ action: 'query', titles: subject(query), redirects: '1', prop: 'pageimages|info|pageprops', piprop: 'thumbnail', pithumbsize: '640', inprop: 'url', format: 'json', formatversion: '2' })) url.searchParams.set(k, v);
    const got = await apiGet(fetch, url.href, 'Wikipedia', signal);
    return 'failed' in got ? (got.failed as PhotoAttempt) : settled(parseWikipedia(got.body));
  },
};

export function parseOpenverse(body: string): PhotoHit[] {
  const data = json<{ results?: { title?: string; url?: string; thumbnail?: string; foreign_landing_url?: string }[] }>(body);
  return (data?.results ?? []).flatMap((r) => hit(r.url ?? r.thumbnail, r.title, r.foreign_landing_url));
}

export const openverse: PhotoEngine = {
  id: 'openverse',
  family: 'openverse',
  gapMs: 1_000,
  kind: 'api',
  async search(query, fetch, signal) {
    const url = new URL('https://api.openverse.org/v1/images/');
    url.searchParams.set('q', subject(query));
    url.searchParams.set('page_size', '12');
    const got = await apiGet(fetch, url.href, 'Openverse', signal);
    return 'failed' in got ? (got.failed as PhotoAttempt) : settled(parseOpenverse(got.body));
  },
};

export function parseCommonsPhotos(body: string): PhotoHit[] {
  const data = json<{ query?: { pages?: { title?: string; index?: number; imageinfo?: { thumburl?: string; descriptionurl?: string; mime?: string }[] }[] } }>(body);
  return [...(data?.query?.pages ?? [])]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((p) => {
      const info = p.imageinfo?.[0];
      return info?.mime?.startsWith('image/') ? hit(info.thumburl, (p.title ?? '').replace(/^File:|\.\w+$/g, ''), info.descriptionurl) : [];
    });
}

export const commonsPhotos: PhotoEngine = {
  id: 'commons-photos',
  family: 'wikimedia',
  gapMs: 300,
  kind: 'api',
  async search(query, fetch, signal) {
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    for (const [k, v] of Object.entries({ action: 'query', generator: 'search', gsrsearch: `${subject(query)} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '10', prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: '640', format: 'json', formatversion: '2' }))
      url.searchParams.set(k, v);
    for (let again = true; ; again = false) {
      const got = await apiGet(fetch, url.href, 'Wikimedia Commons', signal);
      if ('failed' in got) return got.failed as PhotoAttempt;
      if (!json<{ error?: unknown }>(got.body)?.error) return settled(parseCommonsPhotos(got.body));
      // "Search is currently too busy": it asks to be tried again later, and a second is often enough.
      if (!again) return { outcome: 'error', reason: 'Wikimedia Commons is too busy.' };
      await systemClock.sleep(1_200, signal);
    }
  },
};

/** Asked in turn until there are enough photos. */
export const PHOTO_ENGINES: readonly PhotoEngine[] = [bingImages, wikipediaPhoto, commonsPhotos, openverse];
/** How many different photos end the search: a row of three, with some to spare for those that can't be downloaded. */
export const ENOUGH_PHOTOS = 6;

/** The person's own search provider, asked for pictures. */
export function customPhotos(config: CustomConfig): PhotoEngine {
  const ask = async (fetch: Fetcher, url: string, init: RequestInit, signal: AbortSignal, read: (body: string) => PhotoHit[]): Promise<PhotoAttempt> => {
    const got = await page(fetch, url, init, signal);
    if ('failed' in got) return got.failed as PhotoAttempt;
    return got.status >= 400 ? { outcome: 'error', reason: `The search provider answered HTTP ${got.status}.` } : settled(read(got.body));
  };
  const base = { id: config.provider, family: config.provider, gapMs: 0, kind: 'api' as const };
  if (config.provider === 'searxng')
    return {
      ...base,
      search(query, fetch, signal) {
        const root = config.url!.trim();
        const url = new URL('search', root.endsWith('/') ? root : `${root}/`);
        for (const [k, v] of Object.entries({ q: query, format: 'json', categories: 'images', safesearch: '2' })) url.searchParams.set(k, v);
        return ask(fetch, url.href, { headers: { Accept: 'application/json' } }, signal, (body) =>
          (json<{ results?: { title?: string; url?: string; img_src?: string; thumbnail_src?: string }[] }>(body)?.results ?? []).flatMap((r) => hit([r.thumbnail_src, r.img_src].find(web), r.title, r.url)),
        );
      },
    };
  if (config.provider === 'brave')
    return {
      ...base,
      search(query, fetch, signal) {
        const url = new URL('https://api.search.brave.com/res/v1/images/search');
        for (const [k, v] of Object.entries({ q: query, count: '20', safesearch: 'strict' })) url.searchParams.set(k, v);
        return ask(fetch, url.href, { headers: { Accept: 'application/json', 'X-Subscription-Token': config.apiKey! } }, signal, (body) =>
          (json<{ results?: { title?: string; url?: string; thumbnail?: { src?: string } }[] }>(body)?.results ?? []).flatMap((r) => hit(r.thumbnail?.src, r.title, r.url)),
        );
      },
    };
  return {
    ...base,
    search(query, fetch, signal) {
      const init = { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey!}` }, body: JSON.stringify({ query, include_images: true, include_image_descriptions: true, max_results: 5 }) };
      // Tavily doesn't say which page a picture is on: the picture's own address stands in for it.
      return ask(fetch, 'https://api.tavily.com/search', init, signal, (body) =>
        (json<{ images?: (string | { url?: string; description?: string })[] }>(body)?.images ?? []).flatMap((i) => (typeof i === 'string' ? hit(i, '', i) : hit(i.url, i.description, i.url))),
      );
    },
  };
}

/**
 * Whether a photo's title is about the very thing named: every part with a digit in it (a model number), and at least
 * half of the rest. A short name without a telling number ("MX Master 3S", "QuietComfort Ultra") needs every word but the
 * maker's, or a sibling model would pass. A product card with another model's picture is worse than one without.
 */
export function showsNamed(name: string, title: string): boolean {
  const wanted = words(name).filter((w) => w.length > 1);
  const flat = words(title).join('');
  const has = (w: string) => flat.includes(w);
  const numbers = wanted.filter((w) => /\d/.test(w));
  const rest = wanted.filter((w) => !/\d/.test(w));
  if (!wanted.length || !numbers.every(has)) return false;
  if (rest.length > 1 && rest.length < 4 && !numbers.some((w) => w.length > 2)) return rest.slice(1).every(has);
  return rest.filter(has).length * 2 >= rest.length;
}

/** A listing of the thing with something else, of something for it, or of an edition that looks different. */
const WITH_OTHERS = /\s\+\s|\b(bundle|combo|set of|kit with|case for|cover for|compatible with|replacement|(?:special|limited) edition|hülle|ersatz\p{L}*|kompatibel)(?!\p{L})/iu;
export const soldAlone = (name: string, title: string): boolean => WITH_OTHERS.test(name) || !WITH_OTHERS.test(title);

/** Whether a page is on the site of the maker a product's name starts with (logitech.com for "Logitech MX Master 4"). */
export function makersPage(name: string, url: string): boolean {
  const [one = '', two = ''] = words(name);
  // "Bambu Lab A1 mini" is on bambulab.com; hosts drop the space and the apostrophe.
  return (URL.parse(url)?.hostname ?? '').split('.').slice(0, -1).some((part) => part.length > 2 && (part === one || part === one + two));
}

/** Sites whose pages open with a video's cover, whatever a seller uploaded, somebody's collage or a project's or an app's banner, not with the thing itself. */
const NOT_THE_THING = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com|facebook\.com|reddit\.com|x\.com|github\.com|gitlab\.com|pinterest\.[a-z.]+|ebay\.[a-z.]+|(?:accio|alibaba|aliexpress|dhgate|temu)\.com|[^.]+\.app)$/;
/** A maker's help pages: they open with a logo or a drawing, and would take the turn of the page that sells the thing. */
const HELP = /(^|\.)(support|help|hub|community|forums?|docs|manuals?|wiki)\./;
export const opensWithIt = (url: string): boolean => {
  const host = URL.parse(url)?.hostname ?? '';
  return !NOT_THE_THING.test(host) && !HELP.test(host);
};

/** As `showsNamed`, for a whole page: one that compares or ranks several things opens with a picture of any of them. */
export function aboutOne(name: string, title: string): boolean {
  const several = /\b(vs\.?|versus|compared?|comparison|vergleich|best|besten?|top \d+|alternatives?|deals?)\b/i;
  return showsNamed(name, title) && (several.test(name) || !several.test(title));
}
