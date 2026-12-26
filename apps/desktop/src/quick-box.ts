/**
 * The quick question (Settings › Shortcuts): a slim bar floating low on the screen, opened with keys that work in every app.
 * It is a window of Atelier on its `/quick` page, which turns into the chat once something was asked. While it is open,
 * dragging anywhere else attaches a screenshot (snip.ts), whose layer lies under it: the bar itself always takes the mouse,
 * and can be dragged to another place. Esc, a click elsewhere or the keys again put it away; it stays loaded, so it is
 * there at once the next time.
 */
import type { BrowserWindow, Display, Rectangle } from 'electron';
import { overlaps } from './snip.ts';

/** See-through room around the bar for its shadow. X11 has none: the window is the bar, cut to its corners. */
export const QUICK_MARGIN = 24;
const BAR = { width: 680, height: 56 } as const;
const CHAT_HEIGHT = 560;
/** Between the bar and the Dock, the taskbar or the edge of the screen. */
const GAP = 12;
/** Put away for longer than this, the next time starts with an empty box. */
const FRESH_AFTER_MS = 5 * 60_000;
/** A page that hasn't drawn its bar by then shows what it has: a sign-in, an error. */
const SHOW_ANYWAY_MS = 5000;
/**
 * Keys held down come again (Windows, X11): the first time after up to a second, then many times a second. The open bar
 * hears them let go. Once it is closed another app hears that, so then only the usual first wait counts.
 */
const REPEAT_OPEN_MS = 1100;
const REPEAT_CLOSED_MS = 600;

/** `zoom`: the app's, which the bar's page has too. */
export const quickSize = (flat = false, zoom = 1) => {
  const margin = flat ? 0 : QUICK_MARGIN;
  return { width: Math.round((BAR.width + 2 * margin) * zoom), height: Math.round((BAR.height + 2 * margin) * zoom) };
};

/** Centered, just above the Dock or taskbar; as wide and tall as the screen allows. */
export function quickPlace(area: Rectangle, height: number, flat = false, zoom = 1): Rectangle {
  const under = flat ? 0 : Math.round(QUICK_MARGIN * zoom);
  const width = Math.min(quickSize(flat, zoom).width, area.width);
  const fits = Math.min(height, area.height - GAP + under);
  return { x: Math.round(area.x + (area.width - width) / 2), y: area.y + area.height - GAP + under - fits, width, height: fits };
}

export interface QuickBoxDeps {
  create(): BrowserWindow;
  /** The display `at` is on, else the one the pointer is on: where the person is looking. */
  display(at?: Rectangle): Pick<Display, 'workArea'>;
  now?(): number;
  /** X11: no see-through margin. */
  flat?: boolean;
  /** Cuts the window to rounded corners (X11). */
  shape?(win: BrowserWindow, bounds: Rectangle): void;
  /** What takes a drag for a screenshot, there while something can still be attached. */
  snip?: { show(): Promise<void>; hide(): void };
  /** End-to-end runs: the window works the same unseen, and takes no screen or focus. */
  unseen?: boolean;
}

export class QuickBox {
  private win: BrowserWindow | null = null;
  private asked = false;
  private hiddenAt = 0;
  /** A screenshot is being taken: losing the focus meanwhile doesn't put it away. */
  private busy = false;
  private menu = false;
  /** How tall what is in the box is, before zoom, also while it is put away. */
  private wanted = 0;
  /** Where its lower edge belongs; near the top of the screen a tall box reaches below it. */
  private bottom = 0;
  /** Where the person dragged it to: it opens there again on that display. */
  private spot: { x: number; bottom: number } | null = null;
  /** Where it was last put, to notice that the system moved it (the chat's header, the bar's mark). */
  private placed: Rectangle | null = null;
  private drag: { x: number; y: number; from: Rectangle } | null = null;
  /** The bar is drawn. Before, its window is see-through and empty. */
  private ready = false;
  /** Asked for, and not on the screen yet. */
  private reveal: (() => void) | null = null;
  private createdAt = 0;
  /** When the keys last came, while they may still be held down. */
  private heldAt: number | null = null;

  constructor(private readonly deps: QuickBoxDeps) {}

  private get zoom(): number {
    return this.win?.webContents.getZoomFactor() ?? 1;
  }

  /** The see-through room around the bar on the screen. */
  private get margin(): number {
    return this.deps.flat ? 0 : Math.round(QUICK_MARGIN * this.zoom);
  }

  /** Its right-click menu is open: that takes no focus the bar would go away for. Returns what to call once it closes. */
  menuOpen(): () => void {
    this.menu = true;
    return () => void (this.menu = false);
  }

  /** The keys that work in every app. */
  pressed(): void {
    const now = this.now();
    const repeat = this.heldAt !== null && now - this.heldAt < (this.win?.isVisible() || this.reveal ? REPEAT_OPEN_MS : REPEAT_CLOSED_MS);
    this.heldAt = now;
    if (!repeat) this.toggle();
  }

  /** Loads the page ahead, so that the first time is as quick as the others. */
  prepare(): void {
    if (!this.win || this.win.isDestroyed()) this.load();
  }

  toggle(): void {
    // Still loading: it comes by itself.
    if (this.reveal) return;
    if (this.win && !this.win.isDestroyed() && this.win.isVisible() && this.win.isFocused()) this.hide();
    else this.show();
  }

  /** The page has a conversation in it now: room to read it, and a click elsewhere no longer puts it away. */
  conversation(on: boolean): void {
    this.asked = on;
    if (!this.win || this.win.isDestroyed()) return;
    this.tall(on ? CHAT_HEIGHT : quickSize(this.deps.flat).height, true);
    if (on) this.deps.snip?.hide();
    else if (this.win.isVisible()) this.takeDrags();
  }

  /** The box grows upwards with what is typed into it and the lists over it: where the person types stays put. */
  resize(height: number): void {
    if (this.asked || !this.win || this.win.isDestroyed()) return;
    this.wanted = Math.round(Math.max(quickSize(this.deps.flat).height, Math.min(height, CHAT_HEIGHT)));
    // Loaded ahead, it has no place yet.
    if (this.placed && !this.reveal) this.tall(this.wanted);
    // The bar says how tall it is as soon as it is there.
    this.ready = true;
    this.reveal?.();
  }

  /** The person drags the bar: `at` is the pointer on the screen, null once it is let go. */
  move(at: { x: number; y: number } | null): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    if (at) {
      this.drag ??= { ...at, from: win.getBounds() };
      const { from } = this.drag;
      // The size too: Windows changes it when a window is only moved between screens of different scales.
      return this.place({ ...from, x: Math.round(from.x + at.x - this.drag.x), y: Math.round(from.y + at.y - this.drag.y) });
    }
    if (!this.drag) return;
    this.drag = null;
    // Let go half outside, it comes back in; its see-through margin may reach over the edge.
    const now = win.getBounds();
    const { workArea: area } = this.deps.display(now);
    const over = this.margin;
    const x = Math.max(area.x - over, Math.min(now.x, area.x + area.width + over - now.width));
    const y = Math.max(area.y - over, Math.min(now.y, area.y + area.height + over - now.height));
    this.bottom = y + now.height;
    this.spot = { x, bottom: this.bottom };
    if (x !== now.x || y !== now.y) this.place({ ...now, x, y });
  }

  /** Whether a point of the screen is on it. */
  covers({ x, y }: { x: number; y: number }): boolean {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return false;
    return overlaps({ x, y, width: 1, height: 1 }, this.win.getBounds());
  }

  /** Moved by the system: that is its place now. Scaled screens round by a pixel. */
  private settle(): void {
    if (!this.placed) return;
    const { x, y, height } = this.win!.getBounds();
    if (Math.abs(x - this.placed.x) <= 2 && Math.abs(y + height - this.placed.y - this.placed.height) <= 2) return;
    this.bottom = y + height;
    this.spot = { x, bottom: this.bottom };
  }

  /** `height` before zoom. */
  private tall(height: number, animate = false): void {
    const win = this.win!;
    this.settle();
    const bounds = win.getBounds();
    const { workArea: area } = this.deps.display(bounds);
    const over = this.margin;
    const next = Math.min(Math.round(height * this.zoom), area.height + 2 * over);
    // Upwards; where the person moved it close to the top, what doesn't fit there goes below.
    const y = Math.max(area.y - over, this.bottom - next);
    if (next !== bounds.height || y !== bounds.y) this.place({ ...bounds, height: next, y }, animate);
  }

  private place(bounds: Rectangle, animate = false): void {
    this.placed = bounds;
    this.win!.setBounds(bounds, animate);
    this.deps.shape?.(this.win!, bounds);
  }

  /** The person dragged a box: `work` takes the picture, with the bar out of it when it would be in it. */
  async screenshot(work: (aside: (onScreen: Rectangle) => Promise<() => void>) => Promise<{ png: Buffer } | { problem: string }>): Promise<void> {
    const win = this.win;
    if (!win || win.isDestroyed() || this.asked || this.busy) return;
    this.busy = true;
    try {
      const result = await work(async (onScreen) => {
        if (!overlaps(onScreen, win.getBounds())) return () => {};
        win.setOpacity(0);
        await new Promise((r) => setTimeout(r, 80));
        return () => void (win.isDestroyed() || win.setOpacity(1));
      });
      if (win.isDestroyed()) return;
      win.webContents.send('quick:shot', result);
      // What the system asks now, and its settings, are under the layer that takes the drags.
      if ('problem' in result && result.problem === 'permission') this.deps.snip?.hide();
      if (!this.deps.unseen && win.isVisible()) win.focus();
    } finally {
      this.busy = false;
    }
  }

  hide(): void {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    this.move(null);
    this.settle();
    this.win.hide();
    this.deps.snip?.hide();
    this.hiddenAt = this.now();
  }

  owns(win: BrowserWindow | null): boolean {
    return !!win && win === this.win;
  }

  /** The connection changed: the page starts over the next time. */
  forget(): void {
    this.deps.snip?.hide();
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
    this.asked = false;
    this.drag = null;
    this.reveal = null;
  }

  private load(): void {
    const win = this.deps.create();
    this.win = win;
    this.asked = false;
    this.ready = false;
    this.reveal = null;
    this.createdAt = this.now();
    this.placed = null;
    this.wanted = quickSize(this.deps.flat).height;
    win.on('blur', () => {
      if (!this.asked && !this.busy && !this.menu) this.hide();
    });
    win.on('closed', () => {
      if (this.win !== win) return;
      this.win = null;
      this.reveal = null;
    });
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyUp') this.heldAt = null;
    });
  }

  private show(): void {
    // Loaded ahead and still without a bar (no connection then, signed out): it starts over.
    if (this.win && !this.win.isDestroyed() && !this.ready && !this.win.isVisible() && this.now() - this.createdAt > SHOW_ANYWAY_MS) this.forget();
    this.prepare();
    const win = this.win!;
    if (this.asked && this.now() - this.hiddenAt > FRESH_AFTER_MS) {
      this.asked = false;
      win.webContents.send('quick:fresh');
    }
    const reveal = () => {
      if (this.win !== win || win.isDestroyed()) return;
      this.reveal = null;
      if (!this.asked) this.arrange();
      if (!this.deps.unseen) {
        win.show();
        win.focus();
      }
      win.webContents.send('quick:shown');
      if (!this.asked) this.takeDrags();
    };
    // Before the bar is drawn there would be nothing to see but the hint of the layer for screenshots.
    if (this.ready) return reveal();
    this.reveal = reveal;
    setTimeout(() => this.reveal === reveal && reveal(), SHOW_ANYWAY_MS);
  }

  /** Where it opens. Once its page is there: only then is the app's zoom known. */
  private arrange(): void {
    const { workArea: area } = this.deps.display();
    const place = quickPlace(area, quickSize(this.deps.flat, this.zoom).height, this.deps.flat, this.zoom);
    const spot = this.spot && overlaps({ x: this.spot.x, y: this.spot.bottom - place.height, width: place.width, height: place.height }, area) ? this.spot : null;
    this.bottom = spot?.bottom ?? place.y + place.height;
    this.place({ ...place, x: spot?.x ?? place.x, y: this.bottom - place.height });
    // A picture or a longer text may still be in it from the last time.
    this.tall(this.wanted);
  }

  /** The layer for screenshots, and the bar over it: only macOS keeps an order between windows that stay on top. */
  private takeDrags(): void {
    const { snip } = this.deps;
    if (!snip) return;
    void snip.show().then(() => {
      if (this.win && !this.win.isDestroyed() && this.win.isVisible()) this.win.moveTop();
    });
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
