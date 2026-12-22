/**
 * What the `Show` tool puts into a conversation as a card of its own: pictures from the web, products, sounds to
 * compare, a quiz, places on a map, the weather, a timer, a picture with arrows and circles on it, a recipe to cook along,
 * a trip, videos at the right minute, something to listen to. The backend looks everything up and stores it with the
 * result, so a card is the same when the conversation is opened again; the model gets a line of text about it.
 */
import { z } from 'zod';

export const SHOW_KINDS = ['pictures', 'products', 'sounds', 'quiz', 'places', 'weather', 'timer', 'markup', 'recipe', 'trip', 'video', 'listen'] as const;
export type ShowKind = (typeof SHOW_KINDS)[number];

/** A picture kept in the blob store, and the page it comes from. */
export const ShownPhoto = z.object({ blob: z.string(), mime: z.string(), title: z.string().optional(), url: z.string().optional(), site: z.string().optional() });
export type ShownPhoto = z.infer<typeof ShownPhoto>;

/** How the sky looks, in the few words a card has an icon for. */
export const Sky = z.enum(['clear', 'partly', 'cloudy', 'fog', 'rain', 'showers', 'sleet', 'snow', 'thunder']);
export type Sky = z.infer<typeof Sky>;

const title = z.string().optional();

export const Shown = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pictures'),
    title,
    /** Two pictures laid over each other with a slider between them, instead of rows. */
    compare: z.boolean().optional(),
    rows: z.array(z.object({ name: z.string(), note: z.string().optional(), photos: z.array(ShownPhoto) })),
  }),
  z.object({
    kind: z.literal('products'),
    title,
    items: z.array(
      z.object({
        name: z.string(),
        price: z.string().optional(),
        shop: z.string().optional(),
        url: z.string().optional(),
        badge: z.string().optional(),
        note: z.string().optional(),
        facts: z.array(z.object({ label: z.string(), value: z.string() })),
        photo: ShownPhoto.optional(),
      }),
    ),
  }),
  z.object({
    kind: z.literal('sounds'),
    title,
    /** The names stay hidden until the person has picked one. */
    blind: z.boolean().optional(),
    items: z.array(z.object({ name: z.string(), note: z.string().optional(), blob: z.string(), mime: z.string(), seconds: z.number().optional() })),
  }),
  z.object({
    kind: z.literal('quiz'),
    title,
    questions: z.array(z.object({ question: z.string(), options: z.array(z.string()), answer: z.number().int().nonnegative(), why: z.string().optional(), hint: z.string().optional() })),
  }),
  z.object({
    kind: z.literal('places'),
    title,
    items: z.array(z.object({ name: z.string(), address: z.string().optional(), note: z.string().optional(), url: z.string().optional(), lat: z.number(), lon: z.number() })),
  }),
  z.object({
    kind: z.literal('weather'),
    place: z.string(),
    timeZone: z.string(),
    now: z.object({ temperature: z.number(), sky: Sky, night: z.boolean().optional(), wind: z.number().optional() }),
    days: z.array(
      z.object({
        /** The day there, as YYYY-MM-DD. */
        date: z.string(),
        min: z.number(),
        max: z.number(),
        sky: Sky,
        /** Millimetres over the day. */
        rain: z.number(),
        hours: z.array(z.object({ time: z.string(), temperature: z.number(), sky: Sky, night: z.boolean().optional(), rain: z.number() })),
      }),
    ),
  }),
  z.object({
    kind: z.literal('timer'),
    title,
    steps: z.array(z.object({ name: z.string(), seconds: z.number().int().positive(), note: z.string().optional() })),
  }),
  z.object({
    kind: z.literal('markup'),
    title,
    photo: ShownPhoto,
    /** Positions and sizes are percentages of the picture; `x`, `y` is the middle of a circle or box, the tip of an arrow. */
    marks: z.array(z.object({ shape: z.enum(['arrow', 'circle', 'box']), x: z.number(), y: z.number(), w: z.number(), h: z.number(), label: z.string() })),
  }),
  z.object({
    kind: z.literal('recipe'),
    title,
    photo: ShownPhoto.optional(),
    /** What the amounts are for; the card counts them up and down from here. */
    servings: z.number().int().positive(),
    ingredients: z.array(z.object({ name: z.string(), amount: z.number().positive().optional(), unit: z.string().optional() })),
    steps: z.array(z.object({ text: z.string(), seconds: z.number().int().positive().optional() })),
  }),
  z.object({
    kind: z.literal('trip'),
    title,
    days: z.array(
      z.object({
        date: z.string().optional(),
        weather: z.object({ sky: Sky, min: z.number(), max: z.number(), rain: z.number() }).optional(),
        stops: z.array(z.object({ name: z.string(), time: z.string().optional(), address: z.string().optional(), note: z.string().optional(), url: z.string().optional(), lat: z.number(), lon: z.number() })),
      }),
    ),
  }),
  z.object({
    kind: z.literal('video'),
    title,
    items: z.array(z.object({ name: z.string(), url: z.string(), channel: z.string().optional(), note: z.string().optional(), photo: ShownPhoto.optional(), start: z.number().int().nonnegative(), chapter: z.string().optional() })),
  }),
  z.object({
    kind: z.literal('listen'),
    title,
    chapters: z.array(z.object({ name: z.string(), text: z.string() })),
  }),
]);
export type Shown = z.infer<typeof Shown>;
export type ShownOf<K extends ShowKind> = Extract<Shown, { kind: K }>;
