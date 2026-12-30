/**
 * Widgets the assistant makes (ARCHITECTURE › Widgets): an artifact of type `widget` is one small script, which the
 * iPhone, the iPad and the Mac run by themselves and draw with their own controls on the Home Screen or the desktop.
 */
import { z } from 'zod';

/** Points a size has, as the assistant designs for it; a device may give a few more. */
export const WIDGET_SIZES = {
  small: { width: 158, height: 158 },
  medium: { width: 338, height: 158 },
  large: { width: 338, height: 354 },
  extraLarge: { width: 715, height: 354 },
  rectangular: { width: 160, height: 72 },
  circular: { width: 72, height: 72 },
} as const;
export type WidgetSize = keyof typeof WIDGET_SIZES;

/** The most a widget's script may be, and what it may keep (characters of JSON). */
export const WIDGET_CODE_MAX = 60_000;
export const WIDGET_STATE_MAX = 60_000;
/** How often a day one widget may ask a model, over all of a person's devices. */
export const WIDGET_ASKS_PER_DAY = 30;
/** What one answer from the web may be, in characters. */
export const WIDGET_FETCH_MAX = 2_000_000;

const Json = z.string().max(WIDGET_STATE_MAX);

export const WidgetSummary = z.object({ id: z.string(), title: z.string(), version: z.number().int(), updatedAt: z.number() });
export type WidgetSummary = z.infer<typeof WidgetSummary>;

/** A widget as a device keeps it: the script, what the person set in it, and what the assistant gave it. */
export const WidgetCopy = WidgetSummary.extend({
  code: z.string(),
  /** What the person set, as JSON text, the same on all their devices; null before the first tap. */
  state: Json.nullable(),
  stateAt: z.number(),
  /** What the assistant put into it (the Widget tool's `data`), as JSON text. */
  feed: Json.nullable(),
  feedAt: z.number(),
});
export type WidgetCopy = z.infer<typeof WidgetCopy>;

export const WidgetSync = z.object({
  id: z.string(),
  /** What was set on this device, and when; the later of the two sides stays. */
  state: Json.optional(),
  stateAt: z.number().int().nonnegative().optional(),
});
export type WidgetSync = z.infer<typeof WidgetSync>;

export const WidgetFetch = z.object({
  id: z.string(),
  url: z.string().max(2000),
  method: z.enum(['GET', 'POST']).default('GET'),
  headers: z.record(z.string(), z.string().max(500)).default({}),
  body: z.string().max(20_000).optional(),
});
export type WidgetFetch = z.infer<typeof WidgetFetch>;

export const WidgetAnswer = z.object({ status: z.number().int(), body: z.string() });
export type WidgetAnswer = z.infer<typeof WidgetAnswer>;

/** Whether a widget that names `hosts` may load `url`: HTTPS only, and only from those hosts. */
export function widgetMayLoad(url: string, hosts: readonly string[]): boolean {
  const u = URL.parse(url);
  return !!u && u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.some((h) => h.toLowerCase() === u.hostname);
}
