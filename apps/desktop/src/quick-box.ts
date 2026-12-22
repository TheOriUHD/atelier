/**
 * The quick question (Settings › Shortcuts): a small box above whatever is on screen, opened with keys that work in every
 * app. It is a window of Atelier on its `/quick` page, which turns into the chat once something was asked. Esc or the keys
 * again put it away; it stays loaded, so it is there at once the next time.
 */
import type { BrowserWindow, Display, Rectangle } from 'electron';

export const QUICK_SIZE = { width: 680, height: 132 } as const;
const CHAT_HEIGHT = 560;
/** Put away for longer than this, the next time starts with an empty box. */
const FRESH_AFTER_MS = 5 * 60_000;

/** Centered, a bit above the middle, where a search box is looked for; never past the screen's edges. */
export function quickPlace(area: Rectangle, height: number): Rectangle {
  const width = Math.min(QUICK_SIZE.width, area.width - 32);
  const top = Math.round(area.height * 0.22);
  const fits = Math.min(height, area.height - 32);
  return { x: Math.round(area.x + (area.width - width) / 2), y: area.y + Math.max(16, Math.min(top, area.height - fits - 16)), width, height: fits };
}

export interface QuickBoxDeps {
  create(): BrowserWindow;
  /** The display the pointer is on: where the person is looking. */
  display(): Pick<Display, 'workArea'>;
  now?(): number;
  /** End-to-end runs: the window works the same unseen, and takes no screen or focus. */
  unseen?: boolean;
}

export class QuickBox {
  private win: BrowserWindow | null = null;
  private asked = false;
  private hiddenAt = 0;

  constructor(private readonly deps: QuickBoxDeps) {}

  toggle(): void {
    if (this.win && !this.win.isDestroyed() && this.win.isVisible() && this.win.isFocused()) this.hide();
    else this.show();
  }

  /** The page has a conversation in it now: room to read it, and a click elsewhere no longer puts it away. */
  conversation(on: boolean): void {
    this.asked = on;
    if (!this.win || this.win.isDestroyed()) return;
    const bounds = this.win.getBounds();
    const { workArea } = this.deps.display();
    const height = on ? Math.min(CHAT_HEIGHT, workArea.height - 32) : QUICK_SIZE.height;
    this.win.setBounds({ ...bounds, height, y: Math.min(bounds.y, workArea.y + workArea.height - height - 16) }, true);
  }

  /** The box grows upwards with what is typed into it and the lists over it: where the person types stays put. */
  resize(height: number): void {
    if (this.asked || !this.win || this.win.isDestroyed()) return;
    const bounds = this.win.getBounds();
    const next = Math.round(Math.max(QUICK_SIZE.height, Math.min(height, CHAT_HEIGHT)));
    if (next === bounds.height) return;
    this.win.setBounds({ ...bounds, height: next, y: Math.max(this.deps.display().workArea.y, bounds.y + bounds.height - next) });
  }

  hide(): void {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    this.win.hide();
    this.hiddenAt = this.now();
  }

  owns(win: BrowserWindow | null): boolean {
    return !!win && win === this.win;
  }

  /** The connection changed: the page starts over the next time. */
  forget(): void {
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
        if (!this.asked) this.hide();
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
    if (!this.asked) win.setBounds(quickPlace(this.deps.display().workArea, QUICK_SIZE.height));
    const reveal = () => {
      if (win.isDestroyed()) return;
      if (!this.deps.unseen) {
        win.show();
        win.focus();
      }
      win.webContents.send('quick:shown');
    };
    // Before its first paint it would be an empty white box.
    if (fresh) win.once('ready-to-show', reveal);
    else reveal();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
