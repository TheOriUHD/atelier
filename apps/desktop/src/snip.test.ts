import { describe, expect, it } from 'vitest';
import { cropOf, overlaps } from './snip.ts';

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
