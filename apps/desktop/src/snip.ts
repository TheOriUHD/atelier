/**
 * Dragging a box over the screen while the quick question is open attaches what is in it. A see-through window over each
 * display takes the drag, under the question's bar and over everything else; it never takes the keyboard, so typing goes on. A click without a drag puts the question away,
 * as a click elsewhere always did.
 *
 * On X11 a window can only be see-through with a compositing manager, so there it shows a picture of the display instead.
 * Wayland lets no app place windows over the others: the quick question has no drag there.
 */
import type { BrowserWindow, Display, NativeImage, Rectangle } from 'electron';

/** Smaller than this it was a click. */
export const DRAG_MIN = 6;

/** The part of a display's picture that `area` (in the display's own coordinates) covers; the picture may be scaled. */
export function cropOf(area: Rectangle, display: { width: number; height: number }, picture: { width: number; height: number }): Rectangle | null {
  const sx = picture.width / display.width;
  const sy = picture.height / display.height;
  const x = Math.max(0, Math.round(area.x * sx));
  const y = Math.max(0, Math.round(area.y * sy));
  const width = Math.min(picture.width, Math.round((area.x + area.width) * sx)) - x;
  const height = Math.min(picture.height, Math.round((area.y + area.height) * sy)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export const overlaps = (a: Rectangle, b: Rectangle): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where the see-through window over a display goes. Windows takes one that covers a whole screen for an app in full
 * screen and drops the taskbar behind the other windows, so there it leaves the taskbar out, or a line at the bottom when
 * the taskbar hides itself and leaves no room of its own.
 */
export function coverBounds({ bounds, workArea }: Pick<Display, 'bounds' | 'workArea'>, platform: string): Rectangle {
  if (platform !== 'win32') return bounds;
  const whole = workArea.width >= bounds.width && workArea.height >= bounds.height;
  return whole ? { ...bounds, height: bounds.height - 1 } : workArea;
}

export type SnipResult = { png: Buffer } | { problem: 'permission' | 'failed' };

export interface SnipDeps {
  displays(): Pick<Display, 'id' | 'bounds' | 'workArea' | 'scaleFactor'>[];
  platform?: string;
  /** The see-through page over a display, not shown yet. */
  create(bounds: Rectangle): BrowserWindow;
  /** The display as it is now; null without the permission to see it. */
  picture(display: Pick<Display, 'id' | 'bounds' | 'scaleFactor'>): Promise<NativeImage | null>;
  /** X11: the windows show the display's picture. */
  frozen: boolean;
  cursor(): { x: number; y: number };
  /** Whether the question's bar is at that point: a drag there isn't one for a screenshot. */
  covered(at: { x: number; y: number }): boolean;
}

interface Cover {
  win: BrowserWindow;
  display: Pick<Display, 'id' | 'bounds' | 'workArea' | 'scaleFactor'>;
  /** Where the window is. */
  place: Rectangle;
  frozen: NativeImage | null;
}

export class Snip {
  private covers: Cover[] = [];
  private open = false;
  private pointer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: SnipDeps) {}

  async show(): Promise<void> {
    if (this.open) return;
    this.open = true;
    const displays = this.deps.displays();
    const key = (list: Pick<Display, 'id' | 'bounds' | 'workArea'>[]) => JSON.stringify(list.map((d) => [d.id, d.bounds, d.workArea]));
    // A monitor or the taskbar came, went or moved.
    if (key(displays) !== key(this.covers.map((c) => c.display)) || this.covers.some((c) => c.win.isDestroyed())) {
      this.destroyAll();
      this.covers = displays.map((display) => {
        const place = coverBounds(display, this.deps.platform ?? process.platform);
        return { display, place, win: this.deps.create(place), frozen: null };
      });
    }
    await Promise.all(
      this.covers.map(async (cover) => {
        if (this.deps.frozen) {
          cover.frozen = await this.deps.picture(cover.display).catch(() => null);
          if (!cover.frozen) return;
        }
        if (cover.win.webContents.isLoading()) await new Promise<void>((done) => cover.win.webContents.once('did-finish-load', () => done()));
        if (!this.open || cover.win.isDestroyed()) return;
        cover.win.webContents.send('snip:start', cover.frozen?.toDataURL() ?? null);
        cover.win.showInactive();
      }),
    );
    if (!this.open || this.pointer) return;
    // A window that isn't the active one hears of no mouse moves on some systems; the hint follows the pointer anyway.
    let last = '';
    this.pointer = setInterval(() => {
      const at = this.deps.cursor();
      const covered = this.deps.covered(at);
      if (last === (last = `${at.x} ${at.y} ${covered}`)) return;
      for (const { win, place } of this.covers) if (!win.isDestroyed() && win.isVisible()) win.webContents.send('snip:pointer', covered ? null : { x: at.x - place.x, y: at.y - place.y });
    }, 30);
  }

  hide(): void {
    this.open = false;
    if (this.pointer) clearInterval(this.pointer);
    this.pointer = null;
    for (const cover of this.covers) {
      cover.frozen = null;
      if (!cover.win.isDestroyed()) cover.win.hide();
    }
  }

  /** `aside`: gets the question out of the picture when it is in it, and returns how to put it back. */
  async take(from: BrowserWindow, area: Rectangle, aside: (onScreen: Rectangle) => Promise<() => void>): Promise<SnipResult> {
    const cover = this.covers.find((c) => c.win === from);
    if (!cover) return { problem: 'failed' };
    const { place, display } = cover;
    const onScreen = { ...area, x: area.x + place.x, y: area.y + place.y };
    const back = cover.frozen ? () => {} : await aside(onScreen);
    try {
      const picture = cover.frozen ?? (await this.deps.picture(cover.display));
      if (!picture) return { problem: 'permission' };
      const crop = cropOf({ ...onScreen, x: onScreen.x - display.bounds.x, y: onScreen.y - display.bounds.y }, display.bounds, picture.getSize(1));
      return crop ? { png: picture.crop(crop).toPNG() } : { problem: 'failed' };
    } catch {
      return { problem: 'failed' };
    } finally {
      back();
    }
  }

  owns(win: BrowserWindow | null): win is BrowserWindow {
    return !!win && this.covers.some((c) => c.win === win);
  }

  destroyAll(): void {
    for (const { win } of this.covers) if (!win.isDestroyed()) win.destroy();
    this.covers = [];
  }
}

/** Not wholly see-through: a click would go to what is behind it. */
export const SNIP_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:rgba(0,0,0,.012);cursor:crosshair;user-select:none;-webkit-user-select:none;font:13px/18px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
#picture{position:fixed;inset:0;width:100%;height:100%;pointer-events:none}
#hint{position:fixed;left:0;top:0;padding:4px 8px;border-radius:6px;background:rgba(28,28,27,.9);color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.25);white-space:nowrap;pointer-events:none}
#area{position:fixed;box-sizing:border-box;border:1.5px solid #D97757;border-radius:3px;background:rgba(217,119,87,.1);box-shadow:0 0 0 1px rgba(255,255,255,.35);pointer-events:none}
[hidden]{display:none!important}
</style></head><body><img id="picture" alt="" hidden><div id="area" hidden></div><div id="hint" hidden>Drag to take a screenshot</div></body></html>`;
