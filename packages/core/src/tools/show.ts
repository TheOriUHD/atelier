/**
 * `Show`: puts a card into the conversation that says it better than text: photos from the web, products with prices,
 * sounds to compare, a quiz, places on a map, the weather, a timer. The model names what to show; the pictures, the
 * map positions and the forecast are looked up here, so none of it is the model's guess, and are stored with the
 * result (protocol/src/shown.ts). The model gets a short text about what the person sees.
 */
import { posix, win32 } from 'node:path';
import { imageId, SHOW_KINDS, unescapeTags, type Shown, type ShownPhoto, type ShowKind } from '@atelier/protocol';
import { audioFacts, checkAudio } from '../images/audio.ts';
import { sniffMime } from '../providers/images.ts';
import { showsNamed, type PhotoHit } from '../shown/photos.ts';
import type { MapService } from '../shown/places.ts';
import type { forecast } from '../shown/weather.ts';
import type { Workspace } from '../workspaces/workspace.ts';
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
}

export interface ShowInput {
  kind: ShowKind;
  title?: string;
  items?: Item[];
  place?: string;
  compare?: boolean;
  blind?: boolean;
}

export interface ShowDeps {
  /** Whether the web may be used at all (the administrator's web search switch): without it only sounds, quizzes, timers and pictures at hand. */
  online: boolean;
  /** Photos of what a query names, best first. */
  photos(query: string, signal: AbortSignal): Promise<PhotoHit[]>;
  /** Downloads one and keeps it. */
  keepPhoto(url: string, signal: AbortSignal): Promise<{ blob: string; mime: string } | null>;
  /** A query as it may leave this computer; throws when it holds a credential. */
  vetted(text: string): Promise<string>;
  /** A picture or sound of this conversation by the id the model knows it by. */
  known(sessionId: string, id: string): Promise<{ blob: string; mime: string } | null>;
  /** The lead picture of a page: one this conversation has read (no title then), or read now if the session may. */
  pagePicture(url: string, ctx: ToolContext): Promise<{ blob: string; mime: string; title: string | null } | null>;
  read(blob: string): Promise<Uint8Array>;
  keep(bytes: Uint8Array, mime: string): Promise<string>;
  workspace(sessionId: string): Promise<Pick<Workspace, 'root' | 'pathSep' | 'runner'> | null>;
  map: Pick<MapService, 'find'>;
  weather(at: { lat: number; lon: number }, signal: AbortSignal): ReturnType<typeof forecast>;
}

/** Kinds that need the web. */
const WEB_KINDS = new Set<ShowKind>(['products', 'places', 'weather']);
const MAX_ITEMS: Record<ShowKind, number> = { pictures: 12, products: 6, sounds: 8, quiz: 20, places: 12, weather: 1, timer: 60 };
const PHOTOS_PER_ROW = 3;

const describe =
  (kinds: readonly ShowKind[], online: boolean) =>
  ({ has }: DescribeContext): string => {
    const all: Record<ShowKind, string> = {
      pictures: `- \`pictures\`: what something looks like (breeds, styles, parts). One item each, ${online ? 'with `search` words for photos from the web, or `picture`' : 'with its `picture`'}. Two items with a \`picture\` each and \`compare\` lay one over the other with a slider.`,
      products: '- `products`: two to five things to buy, side by side, each with its photo, `price` as you found it with the currency, `shop`, `url` of the page you read it on, two to five short `facts` with the same labels on every item, and a `badge` ("Best value") on at most two. Look prices up first, never from memory; the card takes its photo from the product’s own page, so link that rather than a list.',
      sounds: '- `sounds`: sound files to compare at the same moment, each by its path in the folder or its `aud_…` id in `sound`. `blind` hides which is which until the person picks.',
      quiz: '- `quiz`: questions to test themselves: the question in `name`, two to five `options`, `answer` (0 is the first), and `why`. Mix where the right answer stands.',
      places: '- `places`: spots on a map: `address` with the street and town, and why it is worth it in `note`. For a walk or route, in order.',
      weather: '- `weather`: the forecast for `place`. No search is needed for it.',
      timer: '- `timer`: steps that run one after another with a sound at each change (a workout, tea, intervals): `seconds` for each and what to do in `note`.',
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

/** A mistake in the call, in words the model can act on. */
class Misuse extends Error {}

/** `offered`: the kinds this session gets; Code only takes those that compare things. */
export function createShowTool(deps: ShowDeps, offered: readonly ShowKind[] = SHOW_KINDS): Tool<ShowInput> {
  const kinds = offered.filter((k) => deps.online || !WEB_KINDS.has(k));
  const has = (...some: ShowKind[]) => some.some((k) => kinds.includes(k));

  /** A picture the model named: one of the conversation's, or a file in the folder. */
  async function picture(ref: string, ctx: ToolContext): Promise<ShownPhoto> {
    const name = ref.trim().replace(/^atelier-image:/, '');
    if (/^img_/.test(name)) {
      const found = await deps.known(ctx.sessionId, name);
      if (!found) throw new Misuse(`There's no picture ${name} in this conversation.`);
      return found;
    }
    if (/^https?:/i.test(name)) throw new Misuse('`picture` takes an img_ id or a file path, not a web address. Use `search`.');
    const bytes = await file(name, ctx);
    const mime = sniffMime(bytes);
    if (!mime) throw new Misuse(`${name} isn't a picture (PNG, JPEG, WebP or GIF).`);
    return { blob: await deps.keep(bytes, mime), mime };
  }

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

  /** A file of the session's folder, and only of it: no other file goes into a card without anyone being asked. */
  async function file(path: string, ctx: ToolContext): Promise<Uint8Array> {
    const ws = await deps.workspace(ctx.sessionId);
    if (!ws) throw new Misuse(`This conversation has no folder, so there is no file ${path}.`);
    const at = ws.pathSep === '\\' ? win32 : posix;
    const full = at.resolve(ws.root, unescapeTags(path));
    const inside = at.relative(ws.root, full);
    if (!inside || inside.startsWith('..') || at.isAbsolute(inside)) throw new Misuse(`${path} is outside the folder: copy it there first.`);
    const read = await ws.runner.call('fs.read', { path: full, encoding: 'base64' }, { signal: ctx.signal }).catch((e: unknown) => {
      throw new Misuse(`Couldn't read ${path}: ${e instanceof Error ? e.message : String(e)}`);
    });
    if (read.truncated) throw new Misuse(`${path} is too large to show.`);
    return new Uint8Array(Buffer.from(read.content, 'base64'));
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
    for (const query of new Set([search ?? name, name])) {
      const [found] = (await photosOf(query, 1, ctx, (h) => showsNamed(name, h.title)).catch(orNone)) ?? [];
      if (found) return found;
    }
    return undefined;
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
        const near = text(input.place, 100);
        const found: (Shown & { kind: 'places' })['items'] = [];
        const missing: string[] = [];
        for (const [i, item] of items.entries()) {
          const name = nameOf(item, i);
          const address = text(item.address, 200);
          const around = (q: string) => (near && !q.toLowerCase().includes(near.toLowerCase()) ? `${q}, ${near}` : q);
          const queries = await Promise.all([...new Set(address ? [around(`${name}, ${address}`), around(address), address] : [around(name), name])].map((q) => deps.vetted(q)));
          const spot = await deps.map.find(queries, ctx.signal);
          if (spot) found.push({ name, address: address ?? spot.label.split(',').slice(1, 4).join(',').trim(), ...some({ note: text(item.note, 300), url: webUrl(item.url) }), lat: spot.lat, lon: spot.lon });
          else missing.push(name);
        }
        if (!found.length) throw new Misuse(`OpenStreetMap doesn't know ${missing.join(', ')}. Give the street and town in \`address\`, or answer without a map.`);
        const lines = found.map((p, i) => `${i + 1}. ${p.name} (${p.lat.toFixed(4)}, ${p.lon.toFixed(4)})`);
        return { shown: { kind: 'places', ...head, items: found }, said: `The person sees a map with:\n${lines.join('\n')}${missing.length ? `\nNot found, so not on the map: ${missing.join(', ')}.` : ''}` };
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
              ...(deps.online ? { search: str, price: str, shop: str, url: str, badge: str, facts: { type: 'array', items: { type: 'object', properties: { label: str, value: str }, required: ['label', 'value'], additionalProperties: false } } } : {}),
              ...(has('places') ? { address: str } : {}),
              sound: str,
              ...(has('quiz') ? { options: { type: 'array', items: str }, answer: { type: 'integer' }, why: str, hint: str } : {}),
              ...(has('timer') ? { seconds: { type: 'integer' } } : {}),
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
        ...(has('places', 'weather') ? { place: { ...str, description: 'weather: where. places: the town they are all in.' } } : {}),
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
