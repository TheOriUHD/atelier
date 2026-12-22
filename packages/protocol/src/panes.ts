/**
 * The panes beside a Code session, as the assistant sees them (packages/core/src/tools/panes.ts): the backend asks the
 * window that shows the session (`panes.ask`), and the window answers (`panes.answer`). What a terminal shows and what
 * a page in the Browser pane says exist only there.
 *
 * A pane is named `terminal`, `diff`…, and a tab in one `terminal/k3f9` or `browser/b7qa`. A reply links to it as
 * `[Dev server](#pane/terminal/k3f9)`.
 */
import { z } from 'zod';

const PaneRef = z.string().min(1).max(80);

export const PaneAsk = z.discriminatedUnion('op', [
  z.object({ op: z.literal('list') }),
  /** What a terminal or a page says: a terminal's last `lines`, a page's text. */
  z.object({ op: z.literal('read'), pane: PaneRef, lines: z.number().int().min(1).max(1000).optional() }),
  /** A picture of a page in the Browser pane. */
  z.object({ op: z.literal('screenshot'), pane: PaneRef }),
  /** A new terminal in the session's folder. */
  z.object({ op: z.literal('terminal'), title: z.string().max(60).optional() }),
]);
export type PaneAsk = z.infer<typeof PaneAsk>;

export const OpenPane = z.object({
  pane: PaneRef,
  title: z.string().max(300),
  /** A page's address. */
  url: z.string().max(4096).optional(),
  /** The tab in front in its pane. */
  front: z.boolean(),
});
export type OpenPane = z.infer<typeof OpenPane>;

export const PaneAnswer = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    panes: z.array(OpenPane).max(100).optional(),
    text: z.string().max(200_000).optional(),
    image: z.object({ dataBase64: z.string().max(8_000_000), width: z.number(), height: z.number() }).optional(),
  }),
  z.object({ ok: z.literal(false), error: z.string().max(500) }),
]);
export type PaneAnswer = z.infer<typeof PaneAnswer>;

/** The start of a link to a pane in a reply. */
export const PANE_LINK = '#pane/';
