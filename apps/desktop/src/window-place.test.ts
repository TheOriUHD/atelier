import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeWindow, readPlace, writePlace } from './window-place.ts';

const main = { x: 0, y: 25, width: 1920, height: 1015 };
const left = { x: -1280, y: 0, width: 1280, height: 1000 };

describe('where the window opens', () => {
  it('in the middle at first, and never larger than the screen', () => {
    expect(placeWindow(null, [main])).toEqual({ width: 1440, height: 900 });
    expect(placeWindow(null, [{ x: 0, y: 0, width: 1366, height: 728 }])).toEqual({ width: 1366, height: 728 });
  });

  it('where it was left, on any screen', () => {
    expect(placeWindow({ x: -1200, y: 40, width: 1000, height: 640, maximized: false }, [main, left])).toEqual({ x: -1200, y: 40, width: 1000, height: 640 });
  });

  it('back on the main screen when its own is gone, or only a corner of it could be reached', () => {
    const saved = { x: -1200, y: 40, width: 1000, height: 640, maximized: false };
    expect(placeWindow(saved, [main])).toEqual({ width: 1000, height: 640 });
    expect(placeWindow({ ...saved, x: 1880 }, [main])).toEqual({ width: 1000, height: 640 });
    expect(placeWindow({ ...saved, x: 100, y: -300 }, [main])).toEqual({ width: 1000, height: 640 });
  });

  it('a further window lies beside the last one', () => {
    expect(placeWindow(null, [main], { x: 60, y: 60, width: 1000, height: 640 })).toEqual({ x: 88, y: 88, width: 1000, height: 640 });
  });

  it('reads back what it wrote, and nothing from a broken file', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'place-')), 'window.json');
    expect(readPlace(path)).toBeNull();
    writePlace(path, { x: 1, y: 2, width: 900, height: 600, maximized: true });
    expect(readPlace(path)).toEqual({ x: 1, y: 2, width: 900, height: 600, maximized: true });
    writeFileSync(path, '{"x":');
    expect(readPlace(path)).toBeNull();
  });
});
