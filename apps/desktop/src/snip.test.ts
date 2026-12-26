import { describe, expect, it } from 'vitest';
import type { BrowserWindow, NativeImage, Rectangle } from 'electron';
import { coverBounds, cropOf, overlaps, Snip } from './snip.ts';

describe('a box dragged over the screen', () => {
  const display = { width: 1440, height: 900 };
  it('is cut out of the sharp picture of a Retina display', () => {
    expect(cropOf({ x: 10, y: 20, width: 100, height: 50 }, display, { width: 2880, height: 1800 })).toEqual({ x: 20, y: 40, width: 200, height: 100 });
  });
  it('never reaches past the display', () => {
    expect(cropOf({ x: 1400, y: 880, width: 100, height: 50 }, display, display)).toEqual({ x: 1400, y: 880, width: 40, height: 20 });
    expect(cropOf({ x: 1440, y: 0, width: 10, height: 10 }, display, display)).toBeNull();
  });
  it('knows whether the bar is in it', () => {
    const bar = { x: 400, y: 800, width: 700, height: 60 };
    expect(overlaps({ x: 0, y: 0, width: 500, height: 801 }, bar)).toBe(true);
    expect(overlaps({ x: 0, y: 0, width: 500, height: 800 }, bar)).toBe(false);
  });
});

describe('the see-through window over a display', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  it('leaves the taskbar out on Windows, which would drop it behind other windows as for an app in full screen', () => {
    expect(coverBounds({ bounds, workArea: { ...bounds, height: 1032 } }, 'win32')).toEqual({ ...bounds, height: 1032 });
    // A taskbar that hides itself leaves no room: a line less than the screen is enough.
    expect(coverBounds({ bounds, workArea: bounds }, 'win32')).toEqual({ ...bounds, height: 1079 });
    expect(coverBounds({ bounds, workArea: { ...bounds, y: 38, height: 960 } }, 'darwin')).toEqual(bounds);
  });

  it('cuts out the right part when the taskbar is at the top or the left', async () => {
    const cut: Rectangle[] = [];
    const picture = { getSize: () => ({ width: 1920, height: 1080 }), crop: (r: Rectangle) => (cut.push(r), { toPNG: () => Buffer.from('png') }) } as unknown as NativeImage;
    const win = { isDestroyed: () => false, isVisible: () => true, showInactive: () => {}, hide: () => {}, webContents: { isLoading: () => false, send: () => {} } } as unknown as BrowserWindow;
    const snip = new Snip({ displays: () => [{ id: 1, bounds, workArea: { x: 60, y: 48, width: 1860, height: 1032 }, scaleFactor: 1 }], platform: 'win32', create: () => win, picture: async () => picture, frozen: false, cursor: () => ({ x: 0, y: 0 }), covered: () => false });
    await snip.show();
    const asked: Rectangle[] = [];
    await snip.take(win, { x: 10, y: 20, width: 100, height: 50 }, async (at) => (asked.push(at), () => {}));
    snip.hide();
    expect(asked).toEqual([{ x: 70, y: 68, width: 100, height: 50 }]);
    expect(cut).toEqual([{ x: 70, y: 68, width: 100, height: 50 }]);
  });
});
