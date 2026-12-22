/**
 * `Show`: puts a card into the conversation that says it better than text: photos from the web, products with prices,
 * sounds to compare, a quiz, places on a map, the weather, a timer, marks on a picture, a recipe, a trip, videos, something
 * to listen to. The model names what to show; the pictures, the
 * map positions and the forecast are looked up here, so none of it is the model's guess, and are stored with the
 * result (protocol/src/shown.ts). The model gets a short text about what the person sees.
 */
import { CalendarDate, ClockTime, imageId, SHOW_KINDS, unescapeTags, type Shown, type ShownPhoto, type ShowKind } from '@atelier/protocol';
import { audioFacts, checkAudio } from '../images/audio.ts';
import { aboutOne, makersPage, opensWithIt, showsNamed, soldAlone, type PhotoHit } from '../shown/photos.ts';
import type { MapService } from '../shown/places.ts';
import { folderFile, Misuse, pictureOf, type PictureDeps } from '../shown/picture-ref.ts';
import { chapterFor, videoId, type Video } from '../shown/video.ts';
import type { forecast } from '../shown/weather.ts';
import { textOutput, type DescribeContext, type Tool, type ToolContext, type ToolOutput } from './types.ts';

interface Item {
  name: string;
  note?: string;
  picture?: string;
  search?: string;
  price?: string;
  shop?: string;
  url?: string;
  badge?: string;
  facts?: { label: string; value: string }[];
  sound?: string;
  options?: string[];
  answer?: number;
  why?: string;
  hint?: string;
  address?: string;
  seconds?: number;
  at?: number[];
  size?: number[];
  shape?: string;
  amount?: number;
  unit?: string;
  day?: number;
  time?: string;
  text?: string;
}

export interface ShowInput {
  kind: ShowKind;
  title?: string;
  items?: Item[];
  place?: string;
  compare?: boolean;
  blind?: boolean;
  picture?: string;
  servings?: number;
  steps?: { text: string; seconds?: number }[];
  date?: string;
}

export interface ShowDeps extends PictureDeps {
  /** Whether the web may be used at all (the administrator's web search switch): without it only sounds, quizzes, timers and pictures at hand. */
  online: boolean;
  /** Photos of what a query names, best first. */
  photos(query: string, signal: AbortSignal): Promise<PhotoHit[]>;
  /** Downloads one and keeps it. */
  keepPhoto(url: string, signal: AbortSignal): Promise<{ blob: string; mime: string } | null>;
  /** A query as it may leave this computer; throws when it holds a credential. */
  vetted(text: string): Promise<string>;
  /** Pages of the web about something, best first. */
  pages(query: string, signal: AbortSignal): Promise<{ url: string; title: string }[]>;
  /** The lead picture of a page: one this conversation has read (no title then), or read now if the session may. */
  pagePicture(url: string, ctx: ToolContext): Promise<{ blob: string; mime: string; title: string | null } | null>;
  read(blob: string): Promise<Uint8Array>;
  map: Pick<MapService, 'find'>;
  weather(at: { lat: number; lon: number }, signal: AbortSignal): ReturnType<typeof forecast>;
  /** A video on YouTube, with its chapters; null when there is none at that address. */
  video(url: string, signal: AbortSignal): Promise<Video | null>;
}

/** Kinds that need the web. */
const WEB_KINDS = new Set<ShowKind>(['products', 'places', 'weather', 'trip', 'video']);
const MAX_ITEMS: Record<ShowKind, number> = { pictures: 12, products: 6, sounds: 8, quiz: 20, places: 12, weather: 1, timer: 60, markup: 8, recipe: 40, trip: 24, video: 4, listen: 12 };
const PHOTOS_PER_ROW = 3;

const describe =
  (kinds: readonly ShowKind[], online: boolean) =>
  ({ has }: DescribeContext): string => {
    const all: Record<ShowKind, string> = {
      pictures: `- \`pictures\`: what something looks like (breeds, styles, parts)${kinds.includes('products') ? ', not things to buy' : ''}. One item each, ${online ? 'with `search` words for photos from the web, or `picture`' : 'with its `picture`'}. Two items with a \`picture\` each and \`compare\` lay one over the other with a slider.`,
      products: '- `products`: whenever they ask what to buy: two to five, each with its photo, `price` as you found it with the currency, `shop`, `url` of the page you read it on, two to five short `facts` with the same labels on every item, and a `badge` ("Best value") on at most two. Look prices up first, never from memory; the card takes its photo from the product’s own page, so link that rather than a list.',
      sounds: '- `sounds`: sound files to compare at the same moment, each by its path in the folder or its `aud_…` id in `sound`. `blind` hides which is which until the person picks.',
      quiz: '- `quiz`: questions to test themselves: the question in `name`, two to five `options`, `answer` (0 is the first), and `why`. Mix where the right answer stands.',
      places: '- `places`: spots on a map: `address` with the street and town, and why it is worth it in `note`. For a walk or route, in order.',
      weather: '- `weather`: the forecast for `place`. No search is needed for it.',
      timer: '- `timer`: steps that run one after another with a sound at each change (a workout, tea, intervals): `seconds` for each and what to do in `note`.',
      markup: '- `markup`: arrows, circles or boxes on a `picture` you have seen (the button to press, the part to loosen): each item a `shape` `at` its place, with its `size`, in percent, and a short `name`.',
      recipe: '- `recipe`: cooking along, one large step at a time: `servings`, the ingredients as `items` with `amount` and `unit`, and `steps`, with `seconds` on those that wait.',
      trip: '- `trip`: a plan over days: each stop with its `day` (1 first), `time`, `address` and `note`, in order, and the first day’s `date` if known. The card adds the map and the weather, and the person can reorder it.',
      video: '- `video`: YouTube videos you found, each by its `url`, opened where it matters: say in `note` what to look for, and give `seconds` only when you read them on the page.',
      listen: '- `listen`: for "read it to me" or something to hear on the way: two to eight chapters, each with a `name` and its `text`, written to be heard: no lists, links or symbols.',
    };
    const list = kinds.map((k) => all[k]);
    return [
      'Shows a card in the conversation where seeing, hearing or trying says it better than text. Use it unasked when the request is about one of these; not for a plain question, at most two a reply, nothing twice.',
      ...list,
      `- \`picture\` is an \`img_…\` id of this conversation${has('WebFetch') ? ' (a page you fetched gives you its picture’s)' : ''} or the path of an image file in the folder.`,
      '- The card stands where you call it. Don’t repeat it in your reply: add what it can’t say, such as your pick and why.',
      ...(has('inline_visual') ? ['- For anything else to see or try, use inline_visual.'] : []),
    ].join('\n');
  };

const text = (value: string | undefined, max: number): string | undefined => {
  const plain = value === undefined ? '' : unescapeTags(String(value)).trim();
  return plain ? plain.slice(0, max) : undefined;
};
/** The fields that have something in them. */
const some = <T extends object>(fields: T): { [K in keyof T]?: Exclude<T[K], undefined> } => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as never;
const webUrl = (value: string | undefined): string | undefined => {
  const url = value ? URL.parse(value.trim()) : null;
  return url && /^https?:$/.test(url.protocol) ? url.href : undefined;
};
const siteOf = (url: string): string => URL.parse(url)?.hostname.replace(/^www\./, '') ?? '';

/** A number within bounds, or undefined for anything else. */
const percent = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : undefined);
const dayAfter = (date: string, days: number): string => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** `offered`: the kinds this session gets; Code only takes those that compare things. */
export function createShowTool(deps: ShowDeps, offered: readonly ShowKind[] = SHOW_KINDS): Tool<ShowInput> {
  const kinds = offered.filter((k) => deps.online || !WEB_KINDS.has(k));
  const has = (...some: ShowKind[]) => some.some((k) => kinds.includes(k));

  const picture = (ref: string, ctx: ToolContext): Promise<ShownPhoto> => pictureOf(deps, ref, ctx);
  const file = (path: string, ctx: ToolContext) => folderFile(deps, path, ctx);

  async function sound(ref: string, ctx: ToolContext) {
    const name = ref.trim();
    const found = /^aud_/.test(name) ? await deps.known(ctx.sessionId, name) : null;
    if (/^aud_/.test(name) && !found) throw new Misuse(`There's no sound ${name} in this conversation.`);
    const bytes = found ? await deps.read(found.blob) : await file(name, ctx);
    let mime: string;
    try {
      mime = checkAudio(bytes);
    } catch (e) {
      throw new Misuse(`${name}: ${(e as Error).message}`);
    }
    const { seconds } = audioFacts(bytes);
    return { blob: found?.blob ?? (await deps.keep(bytes, mime)), mime, ...(seconds !== undefined ? { seconds } : {}) };
  }

  /** Up to `count` photos of `query`, each from another page. */
  async function photosOf(query: string, count: number, ctx: ToolContext, fits: (hit: PhotoHit) => boolean = () => true): Promise<ShownPhoto[]> {
    if (!deps.online) return [];
    const pages = new Set<string>();
    const hits = (await deps.photos(query, ctx.signal)).filter((h) => fits(h) && !pages.has(h.url) && pages.add(h.url));
    const kept: ShownPhoto[] = [];
    // A few at once, a few spare: some sites turn a download away.
    for (let at = 0; at < Math.min(hits.length, count * 4) && kept.length < count; at += count) {
      const got = await Promise.all(hits.slice(at, at + count).map(async (h) => ({ h, photo: await deps.keepPhoto(h.image, ctx.signal) })));
      for (const { h, photo } of got)
        if (photo && kept.length < count && !kept.some((k) => k.blob === photo.blob)) kept.push({ blob: photo.blob, mime: photo.mime, url: h.url, site: siteOf(h.url), ...(h.title ? { title: h.title } : {}) });
    }
    return kept;
  }

  /** A photo of that very product: from the page the card links to, else by a search whose results name it. */
  async function productPhoto(name: string, search: string | undefined, url: string | undefined, ctx: ToolContext): Promise<ShownPhoto | undefined> {
    const orNone = (e: unknown) => {
      if (ctx.signal.aborted) throw e;
      return null;
    };
    const page = url ? await deps.pagePicture(url, ctx).catch(orNone) : null;
    // A shop's front page or a "not found" has a picture too: its logo.
    if (page && url && (page.title === null || showsNamed(name, page.title))) return { blob: page.blob, mime: page.mime, url, site: siteOf(url) };
    const about = (title: string) => aboutOne(name, title) && soldAlone(name, title);
    const tried = new Set([url]);
    const pagesFor = async (query: string) => ((await deps.pages(query, ctx.signal).catch(orNone)) ?? []).filter((p) => !tried.has(p.url) && tried.add(p.url) && opensWithIt(p.url) && about(p.title));
    const pages = await pagesFor(name);
    const leadOf = async (some: { url: string }[]): Promise<ShownPhoto | undefined> => {
      for (const { url: at } of some) {
        const lead = await deps.pagePicture(at, ctx).catch(orNone);
        if (!lead || (lead.title !== null && !about(lead.title))) continue;
        // The picture its front page has too is the site's own (a logo), whatever its file is called.
        const front = await deps.pagePicture(new URL('/', at).href, ctx).catch(orNone);
        if (front?.blob !== lead.blob) return { blob: lead.blob, mime: lead.mime, url: at, site: siteOf(at) };
      }
      return undefined;
    };
    // A row called "MX Master 4" may name its maker in the search words only.
    const makers = (at: string) => makersPage(name, at) || (search !== undefined && makersPage(search, at));
    // The maker's own page is the surest; then a photo named after it; then a shop's or a review's page.
    const own = await leadOf(pages.filter((p) => makers(p.url)).slice(0, 3));
    if (own) return own;
    for (const query of new Set([search ?? name, name])) {
      const [found] = (await photosOf(query, 1, ctx, (h) => showsNamed(name, h.title) && soldAlone(name, h.title)).catch(orNone)) ?? [];
      if (found) return found;
    }
    const shops = await leadOf(pages.filter((p) => !makers(p.url)).slice(0, 4));
    if (shops) return shops;
    // Another engine may answer other words, with pages that can be read.
    const more = await pagesFor(search && search !== name ? search : `${name} official product page`);
    return leadOf([...more.filter((p) => makers(p.url)), ...more.filter((p) => !makers(p.url))].slice(0, 4));
  }

  /** Where each item is, one after the other, as OpenStreetMap asks; null for one it doesn't know. */
  async function spots(items: Item[], near: string | undefined, ctx: ToolContext) {
    const missing: string[] = [];
    const placed: { item: Item; at: { name: string; address: string; lat: number; lon: number } }[] = [];
    for (const [i, item] of items.entries()) {
      const name = text(item.name, 300);
      if (!name) throw new Misuse(`Item ${i + 1} has no \`name\`.`);
      const address = text(item.address, 200);
      const around = (q: string) => (near && !q.toLowerCase().includes(near.toLowerCase()) ? `${q}, ${near}` : q);
      const queries = await Promise.all([...new Set(address ? [around(`${name}, ${address}`), around(address), address] : [around(name), name])].map((q) => deps.vetted(q)));
      const spot = await deps.map.find(queries, ctx.signal);
      if (spot) placed.push({ item, at: { name, address: address ?? spot.label.split(',').slice(1, 4).join(',').trim(), lat: spot.lat, lon: spot.lon } });
      else missing.push(name);
    }
    if (!placed.length) throw new Misuse(`OpenStreetMap doesn't know ${missing.join(', ')}. Give the street and town in \`address\`, or answer without a map.`);
    return { placed, missing: missing.length ? `\nNot found, so not on the map: ${missing.join(', ')}.` : '' };
  }

  async function make(input: ShowInput, ctx: ToolContext): Promise<{ shown: Shown; said: string }> {
    const items = input.items ?? [];
    if (items.length > MAX_ITEMS[input.kind]) throw new Misuse(`${input.kind} takes at most ${MAX_ITEMS[input.kind]} items; you gave ${items.length}.`);
    const title = text(input.title, 120);
    const head = title ? { title } : {};
    const need = (least: number, what: string) => {
      if (items.length < least) throw new Misuse(`${input.kind} needs ${least === 1 ? 'at least one item' : `at least ${least} items`}: ${what}.`);
    };
    const nameOf = (item: Item, i: number): string => {
      const name = text(item.name, 300);
      if (!name) throw new Misuse(`Item ${i + 1} has no \`name\`.`);
      return name;
    };
    switch (input.kind) {
      case 'pictures': {
        need(1, 'what to show');
        // By the words given, else by the thing's own name: a long search finds little in a library of photos.
        const found = async (item: Item, name: string, count: number) => {
          const search = text(item.search, 200);
          // A certain model ("MX Master 4"), not a label ("Option 2"): only photos that name it, as on a product card.
          const model = (name.match(/[\p{L}\p{N}]*\d[\p{L}\p{N}]*/gu) ?? []).filter((w) => !search || search.toLowerCase().includes(w.toLowerCase()));
          if (model.length) {
            const named = await photosOf(search ?? name, count, ctx, (h) => showsNamed(name, h.title) && soldAlone(name, h.title));
            const one = named.length ? undefined : await productPhoto(name, search, undefined, ctx);
            return one ? [one] : named;
          }
          const first = await photosOf(search ?? name, count, ctx);
          return first.length || !search || search === name ? first : photosOf(name, count, ctx);
        };
        const rows = await Promise.all(
          items.map(async (item, i) => ({
            name: nameOf(item, i),
            ...some({ note: text(item.note, 300) }),
            photos: item.picture ? [await picture(item.picture, ctx)] : await found(item, nameOf(item, i), items.length > 6 ? 1 : PHOTOS_PER_ROW),
          })),
        );
        const compare = input.compare === true && rows.length === 2 && rows.every((r) => r.photos.length > 0);
        if (input.compare && !compare) throw new Misuse('`compare` takes exactly two items, each with a `picture`.');
        const seenRows = rows.filter((r) => r.photos.length);
        if (!seenRows.length) throw new Misuse('No pictures were found. Say so, or describe it in words.');
        const lines = rows.map((r) => (r.photos.length ? `- ${r.name}: ${r.photos.map((p) => `${imageId(p.blob)}${p.site ? ` (${p.title ? `“${p.title}”, ` : ''}${p.site})` : ''}`).join('; ')}` : `- ${r.name}: no picture was found, so it isn't shown`));
        const seen = rows.some((r) => r.photos.some((p) => p.site)) ? '\nYou have not seen these photos: go by their titles, and don’t describe details in them.' : '';
        return { shown: { kind: 'pictures', ...head, ...(compare ? { compare } : {}), rows: seenRows }, said: `The person sees ${compare ? 'the two pictures with a slider between them' : 'these pictures'}:\n${lines.join('\n')}${seen}` };
      }
      case 'products': {
        need(1, 'the products');
        const made = await Promise.all(
          items.map(async (item, i) => {
            const name = nameOf(item, i);
            const url = webUrl(item.url);
            const photo = item.picture ? await picture(item.picture, ctx) : await productPhoto(name, text(item.search, 200), url, ctx);
            return {
              name,
              ...some({ price: text(item.price, 60), shop: text(item.shop, 60), url, badge: text(item.badge, 30), note: text(item.note, 300), photo }),
              facts: (item.facts ?? []).slice(0, 6).flatMap((f) => { const label = text(f.label, 40); const value = text(f.value, 120); return label && value ? [{ label, value }] : []; }),
            };
          }),
        );
        const bare = made.filter((m) => !('photo' in m)).map((m) => m.name);
        return { shown: { kind: 'products', ...head, items: made }, said: `The person sees ${made.length} product card${made.length === 1 ? '' : 's'}${bare.length ? ` (no matching photo for ${bare.join(', ')})` : ', each with its photo'}.` };
      }
      case 'sounds': {
        need(1, 'the sound files');
        const made = await Promise.all(items.map(async (item, i) => {
          if (!item.sound) throw new Misuse(`Item ${i + 1} has no \`sound\`: the path of a sound file in the folder, or an aud_ id.`);
          return { name: nameOf(item, i), ...some({ note: text(item.note, 300) }), ...(await sound(item.sound, ctx)) };
        }));
        const blind = input.blind === true && made.length > 1;
        return { shown: { kind: 'sounds', ...head, ...(blind ? { blind } : {}), items: made }, said: `The person can play and compare ${made.length} sound${made.length === 1 ? '' : 's'}${blind ? ' without knowing which is which: don’t give it away in your reply' : ''}. You can't hear them.` };
      }
      case 'quiz': {
        need(1, 'the questions');
        const questions = items.map((item, i) => {
          const options = (item.options ?? []).map((o) => text(o, 200) ?? '').filter(Boolean).slice(0, 6);
          if (options.length < 2) throw new Misuse(`Question ${i + 1} needs at least two \`options\`.`);
          if (!Number.isInteger(item.answer) || item.answer! < 0 || item.answer! >= options.length) throw new Misuse(`Question ${i + 1}: \`answer\` is the place of the right option, from 0 to ${options.length - 1}.`);
          return { question: nameOf(item, i), options, answer: item.answer!, ...some({ why: text(item.why, 500), hint: text(item.hint, 300) }) };
        });
        return { shown: { kind: 'quiz', ...head, questions }, said: `The person sees the quiz (${questions.length} question${questions.length === 1 ? '' : 's'}) and gets each answer as they go. Don't give answers away in your reply; they can send you their result.` };
      }
      case 'places': {
        need(1, 'the places');
        const { placed, missing } = await spots(items, text(input.place, 100), ctx);
        const lines = placed.map(({ at }, i) => `${i + 1}. ${at.name} (${at.lat.toFixed(4)}, ${at.lon.toFixed(4)})`);
        return { shown: { kind: 'places', ...head, items: placed.map(({ item, at }) => ({ ...at, ...some({ note: text(item.note, 300), url: webUrl(item.url) }) })) }, said: `The person sees a map with:\n${lines.join('\n')}${missing}` };
      }
      case 'trip': {
        need(1, 'the stops');
        const start = input.date === undefined ? undefined : CalendarDate.safeParse(input.date).data;
        if (input.date !== undefined && !start) throw new Misuse('`date` is the first day, as YYYY-MM-DD.');
        const { placed, missing } = await spots(items, text(input.place, 100), ctx);
        const count = Math.max(...placed.map(({ item }) => item.day ?? 1));
        if (!Number.isInteger(count) || count < 1 || count > 21) throw new Misuse('`day` counts from 1, up to 21.');
        const days = Array.from({ length: count }, (_, i) => ({
          ...(start ? { date: dayAfter(start, i) } : {}),
          stops: placed.filter(({ item }) => (item.day ?? 1) === i + 1).map(({ item, at }) => ({ ...at, ...some({ time: ClockTime.safeParse(item.time).data, note: text(item.note, 300), url: webUrl(item.url) }) })),
        }));
        // The forecast where each day begins; a trip further off than it reaches has none.
        const forecasts = new Map<string, ReturnType<ShowDeps['weather']>>();
        const withWeather = await Promise.all(days.map(async (day) => {
          const [first] = day.stops;
          if (!day.date || !first) return day;
          const key = `${first.lat.toFixed(1)},${first.lon.toFixed(1)}`;
          if (!forecasts.has(key)) forecasts.set(key, deps.weather(first, ctx.signal));
          const that = await forecasts.get(key)!.then((w) => w.days.find((d) => d.date === day.date), () => undefined);
          return that ? { ...day, weather: { sky: that.sky, min: that.min, max: that.max, rain: that.rain } } : day;
        }));
        const lines = withWeather.map((d, i) => `- Day ${i + 1}${d.date ? ` (${d.date})` : ''}: ${d.stops.map((x) => x.name).join(', ') || 'nothing'}${'weather' in d && d.weather ? `; ${d.weather.sky}, ${Math.round(d.weather.min)} to ${Math.round(d.weather.max)}°C` : ''}`);
        return { shown: { kind: 'trip', ...head, days: withWeather }, said: `The person sees the trip with a map:\n${lines.join('\n')}${missing}\nThey can reorder the stops and add it to their calendar.` };
      }
      case 'markup': {
        need(1, 'the marks');
        if (!input.picture) throw new Misuse('markup needs `picture`: an img_ id of this conversation, or a file in the folder.');
        const marks = items.map((item, i) => {
          const [x, y] = [percent(item.at?.[0]), percent(item.at?.[1])];
          if (x === undefined || y === undefined) throw new Misuse(`Mark ${i + 1} needs \`at\`: [x, y] in percent of the picture.`);
          const shape = item.shape === 'arrow' || item.shape === 'box' ? item.shape : 'circle';
          return { shape, x, y, w: percent(item.size?.[0]) || 12, h: percent(item.size?.[1]) || percent(item.size?.[0]) || 12, label: text(item.name, 80) ?? '' } as const;
        });
        return { shown: { kind: 'markup', ...head, photo: await picture(input.picture, ctx), marks }, said: `The person sees the picture with ${marks.length} mark${marks.length === 1 ? '' : 's'} on it, numbered in order.` };
      }
      case 'recipe': {
        need(1, 'the ingredients');
        const steps = (input.steps ?? []).flatMap((s) => {
          const what = text(s.text, 600);
          const seconds = Math.round(s.seconds ?? 0);
          return what ? [{ text: what, ...(seconds > 0 && seconds <= 86_400 ? { seconds } : {}) }] : [];
        });
        if (!steps.length || steps.length > 40) throw new Misuse('recipe needs `steps`, from 1 to 40, each with its `text`.');
        const servings = Math.round(input.servings ?? 0);
        if (servings < 1 || servings > 100) throw new Misuse('recipe needs `servings`: how many the amounts are for.');
        const ingredients = items.map((item, i) => ({ name: nameOf(item, i), ...some({ amount: typeof item.amount === 'number' && item.amount > 0 ? item.amount : undefined, unit: text(item.unit, 20) }) }));
        const photo = input.picture ? await picture(input.picture, ctx) : undefined;
        return { shown: { kind: 'recipe', ...head, ...(photo ? { photo } : {}), servings, ingredients, steps }, said: `The person sees the recipe for ${servings}, with ${ingredients.length} ingredients, and can cook along step by step. Don't repeat it in your reply.` };
      }
      case 'video': {
        need(1, 'the videos');
        const missing: string[] = [];
        const said: string[] = [];
        const made = (await Promise.all(items.map(async (item, i) => {
          const name = nameOf(item, i);
          if (!item.url || !videoId(item.url)) throw new Misuse(`Video ${i + 1} needs \`url\`: the address of a YouTube video.`);
          const video = await deps.video(item.url, ctx.signal);
          if (!video) return void missing.push(name);
          const note = text(item.note, 300);
          const given = Math.round(item.seconds ?? URL.parse(item.url)?.searchParams.get('t')?.match(/^\d+/)?.map(Number)[0] ?? 0);
          const chapter = given > 0 ? video.chapters.findLast((c) => c.at <= given) : chapterFor(video.chapters, `${name} ${note ?? ''}`);
          const start = given > 0 ? given : (chapter?.at ?? 0);
          const photo = video.image ? await deps.keepPhoto(video.image, ctx.signal).catch(() => null) : null;
          said.push(`- “${video.title}”${video.channel ? ` by ${video.channel}` : ''}, from ${Math.floor(start / 60)}:${String(start % 60).padStart(2, '0')}${chapter ? ` (“${chapter.name}”)` : ''}${video.chapters.length && !chapter ? `. Its chapters: ${video.chapters.slice(0, 30).map((c) => `${c.at}s ${c.name}`).join('; ')}` : ''}`);
          return { name: video.title.slice(0, 200), url: video.url, start, ...some({ channel: video.channel, note, chapter: chapter?.name }), ...(photo ? { photo: { blob: photo.blob, mime: photo.mime } } : {}) };
        }))).filter((v) => v !== undefined);
        if (!made.length) throw new Misuse('YouTube has no such video. Search for one, and use an address you found.');
        return { shown: { kind: 'video', ...head, items: made }, said: `The person sees:\n${said.join('\n')}${missing.length ? `\nNot on YouTube, so not shown: ${missing.join(', ')}.` : ''}\nYou have not watched them: go by titles and chapters.` };
      }
      case 'listen': {
        need(1, 'the chapters');
        const chapters = items.map((item, i) => {
          const spoken = text(item.text, 6000);
          if (!spoken) throw new Misuse(`Chapter ${i + 1} has no \`text\` to read.`);
          return { name: nameOf(item, i).slice(0, 120), text: spoken };
        });
        const minutes = Math.max(1, Math.round(chapters.reduce((n, c) => n + c.text.length, 0) / 900));
        return { shown: { kind: 'listen', ...head, chapters }, said: `The person can listen to ${chapters.length} chapter${chapters.length === 1 ? '' : 's'}, about ${minutes} minute${minutes === 1 ? '' : 's'}, read by their own device's voice, and read along.` };
      }
      case 'weather': {
        const place = text(input.place ?? items[0]?.name, 100);
        if (!place) throw new Misuse('weather needs `place`, a town or address.');
        const spot = await deps.map.find([await deps.vetted(place)], ctx.signal);
        if (!spot) throw new Misuse(`OpenStreetMap doesn't know a place called ${place}.`);
        const weather = await deps.weather(spot, ctx.signal);
        const parts = spot.label.split(',').map((p) => p.trim());
        const where = parts.length > 1 ? `${spot.name}, ${parts.at(-1)}` : spot.name;
        const t = (n: number) => `${Math.round(n)}°C`;
        const days = weather.days.map((d) => `- ${new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}: ${d.sky}, ${t(d.min)} to ${t(d.max)}, ${d.rain ? `${d.rain} mm rain or snow` : 'dry'}`);
        return { shown: { kind: 'weather', place: where, ...weather }, said: `The person sees the forecast for ${where} (${spot.label}). Now ${t(weather.now.temperature)}, ${weather.now.sky}.\n${days.join('\n')}\nFrom MET Norway. Answer what they asked in a sentence or two; the card has the numbers.` };
      }
      case 'timer': {
        need(1, 'the steps');
        const steps = items.map((item, i) => {
          const seconds = Math.round(item.seconds ?? 0);
          if (seconds < 1 || seconds > 86_400) throw new Misuse(`Step ${i + 1} needs \`seconds\`, from 1 to 86400.`);
          return { name: nameOf(item, i), seconds, ...some({ note: text(item.note, 200) }) };
        });
        const total = steps.reduce((n, s) => n + s.seconds, 0);
        return { shown: { kind: 'timer', ...head, steps }, said: `The person sees a timer with ${steps.length} step${steps.length === 1 ? '' : 's'}, ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} in all. They start it themselves.` };
      }
    }
  }

  const str = { type: 'string' } as const;
  return {
    name: 'Show',
    readOnly: true,
    description: describe(kinds, deps.online),
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: kinds },
        title: { ...str, description: 'A short heading, only when the reply doesn’t say it already.' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { ...str, description: has('quiz') ? 'What it is; for quiz, the question.' : 'What it is.' },
              note: { ...str, description: 'One short line.' },
              picture: str,
              ...(has('markup') ? { at: { type: 'array', items: { type: 'number' }, description: 'markup: [x, y] in percent.' }, size: { type: 'array', items: { type: 'number' } }, shape: { type: 'string', enum: ['arrow', 'circle', 'box'] } } : {}),
              ...(has('recipe') ? { amount: { type: 'number' }, unit: str } : {}),
              ...(has('trip') ? { day: { type: 'integer' }, time: { ...str, description: 'HH:MM' } } : {}),
              ...(has('listen') ? { text: str } : {}),
              ...(deps.online ? { search: str, price: str, shop: str, url: str, badge: str, facts: { type: 'array', items: { type: 'object', properties: { label: str, value: str }, required: ['label', 'value'], additionalProperties: false } } } : {}),
              ...(has('places', 'trip') ? { address: str } : {}),
              sound: str,
              ...(has('quiz') ? { options: { type: 'array', items: str }, answer: { type: 'integer' }, why: str, hint: str } : {}),
              ...(has('timer', 'video') ? { seconds: { type: 'integer' } } : {}),
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
        ...(has('places', 'weather', 'trip') ? { place: { ...str, description: 'weather: where. places, trip: the town they are all in.' } } : {}),
        ...(has('markup', 'recipe') ? { picture: { ...str, description: 'markup: the picture to draw on.' } } : {}),
        ...(has('recipe') ? { servings: { type: 'integer' }, steps: { type: 'array', items: { type: 'object', properties: { text: str, seconds: { type: 'integer' } }, required: ['text'], additionalProperties: false } } } : {}),
        ...(has('trip') ? { date: { ...str, description: 'trip: its first day, YYYY-MM-DD.' } } : {}),
        compare: { type: 'boolean' },
        blind: { type: 'boolean' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    async run(input, ctx): Promise<ToolOutput> {
      if (!(kinds as readonly string[]).includes(input.kind)) return textOutput(`Show has no "${String(input.kind)}" here. It knows ${kinds.join(', ')}.`, true);
      try {
        const { shown, said } = await make(input, ctx);
        return { ...textOutput(said), shown };
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        return textOutput(error instanceof Error ? error.message : String(error), true);
      }
    },
  };
}
