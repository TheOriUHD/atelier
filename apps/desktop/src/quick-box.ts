/**
 * The quick question (Settings › Shortcuts): a slim bar floating low on the screen, opened with keys that work in every app.
 * It is a window of Atelier on its `/quick` page, which turns into the chat once something was asked. While it is open,
 * dragging anywhere attaches a screenshot (snip.ts). Esc, a click elsewhere or the keys again put it away; it stays loaded,
 * so it is there at once the next time.
 */
import type { BrowserWindow, Display, Rectangle } from 'electron';
import { overlaps } from './snip.ts';

/** See-through room around the bar for its shadow. X11 has none: the window is the bar, cut to its corners. */
export const QUICK_MARGIN = { top: 16, side: 24, bottom: 28 } as const;
const BAR = { width: 680, height: 56 } as const;
const CHAT_HEIGHT = 560;
/** Between the bar and the Dock, the taskbar or the edge of the screen. */
const GAP = 12;
/** Put away for longer than this, the next time starts with an empty box. */
const FRESH_AFTER_MS = 5 * 60_000;

export const quickSize = (flat = false) => (flat ? BAR : { width: BAR.width + 2 * QUICK_MARGIN.side, height: BAR.height + QUICK_MARGIN.top + QUICK_MARGIN.bottom });

/** Centered, just above the Dock or taskbar; as wide and tall as the screen allows. */
export function quickPlace(area: Rectangle, height: number, flat = false): Rectangle {
  const under = flat ? 0 : QUICK_MARGIN.bottom;
  const width = Math.min(quickSize(flat).width, area.width);
  const fits = Math.min(height, area.height - GAP + under);
  return { x: Math.round(area.x + (area.width - width) / 2), y: area.y + area.height - GAP + under - fits, width, height: fits };
}

export interface QuickBoxDeps {
  create(): BrowserWindow;
  /** The display the pointer is on: where the person is looking. */
  display(): Pick<Display, 'workArea'>;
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

  constructor(private readonly deps: QuickBoxDeps) {}

  toggle(): void {
    if (this.win && !this.win.isDestroyed() && this.win.isVisible() && this.win.isFocused()) this.hide();
    else this.show();
  }

  /** The page has a conversation in it now: room to read it, and a click elsewhere no longer puts it away. */
  conversation(on: boolean): void {
    this.asked = on;
    if (!this.win || this.win.isDestroyed()) return;
    this.tall(on ? CHAT_HEIGHT : quickSize(this.deps.flat).height, true);
    if (on) this.deps.snip?.hide();
    else if (this.win.isVisible()) void this.deps.snip?.show();
  }

  /** The box grows upwards with what is typed into it and the lists over it: where the person types stays put. */
  resize(height: number): void {
    if (this.asked || !this.win || this.win.isDestroyed()) return;
    this.tall(Math.round(Math.max(quickSize(this.deps.flat).height, Math.min(height, CHAT_HEIGHT))));
  }

  private tall(height: number, animate = false): void {
    const win = this.win!;
    const bounds = win.getBounds();
    const bottom = bounds.y + bounds.height;
    // On a small screen, or where the person moved it to, it doesn't grow past the top.
    const next = Math.min(height, Math.max(quickSize(this.deps.flat).height, bottom - this.deps.display().workArea.y));
    if (next !== bounds.height) this.place({ ...bounds, height: next, y: bottom - next }, animate);
  }

  private place(bounds: Rectangle, animate = false): void {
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
      if (!this.deps.unseen && win.isVisible()) win.focus();
    } finally {
      this.busy = false;
    }
  }

  hide(): void {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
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
  }

  private show(): void {
    const fresh = !this.win || this.win.isDestroyed();
    if (fresh) {
      const win = this.deps.create();
      this.win = win;
      this.asked = false;
      win.on('blur', () => {
        if (!this.asked && !this.busy) this.hide();
      });
      win.on('closed', () => {
        if (this.win === win) this.win = null;
      });
    }
    const win = this.win!;
    if (!fresh && this.asked && this.now() - this.hiddenAt > FRESH_AFTER_MS) {
      this.asked = false;
      win.webContents.send('quick:fresh');
    }
    if (!this.asked) this.place(quickPlace(this.deps.display().workArea, quickSize(this.deps.flat).height, this.deps.flat));
    const reveal = () => {
      if (win.isDestroyed()) return;
      if (!this.deps.unseen) {
        win.show();
        win.focus();
      }
      win.webContents.send('quick:shown');
      if (!this.asked) void this.deps.snip?.show();
    };
    // Before its first paint it would be an empty white box.
    if (fresh) win.once('ready-to-show', reveal);
    else reveal();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
