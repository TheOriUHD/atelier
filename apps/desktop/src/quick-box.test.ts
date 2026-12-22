import { EventEmitter } from 'node:events';
import type { BrowserWindow, Rectangle } from 'electron';
import { describe, expect, it } from 'vitest';
import { QuickBox, quickPlace, quickSize } from './quick-box.ts';

const area = { x: 100, y: 25, width: 1440, height: 875 };

class Win extends EventEmitter {
  sent: string[] = [];
  bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  visible = false;
  gone = false;
  webContents = { send: (channel: string) => void this.sent.push(channel) };
  opacity = 1;
  setOpacity = (o: number) => void (this.opacity = o);
  isDestroyed = () => this.gone;
  isVisible = () => this.visible;
  isFocused = () => this.visible;
  getBounds = () => this.bounds;
  setBounds = (b: Rectangle) => void (this.bounds = b);
  show = () => void (this.visible = true);
  focus = () => {};
  hide = () => void (this.visible = false);
  destroy = () => void (this.gone = true);
}

function make() {
  const wins: Win[] = [];
  let now = 0;
  const snip = { open: false, show: async () => void (snip.open = true), hide: () => void (snip.open = false) };
  const box = new QuickBox({
    create: () => {
      wins.push(new Win());
      return wins.at(-1)! as unknown as BrowserWindow;
    },
    display: () => ({ workArea: area }),
    now: () => now,
    snip,
  });
  return { box, wins, snip, pass: (ms: number) => (now += ms) };
}

describe('the quick question', () => {
  it('floats centered just above the Dock and fits a small screen', () => {
    // 12 px between the bar and the Dock; the shadow's room reaches over it.
    expect(quickPlace(area, quickSize().height)).toEqual({ x: 456, y: 816, width: 728, height: 100 });
    expect(quickPlace(area, quickSize(true).height, true)).toEqual({ x: 480, y: 832, width: 680, height: 56 });
    expect(quickPlace({ x: 0, y: 0, width: 500, height: 300 }, 560)).toEqual({ x: 0, y: 0, width: 500, height: 316 });
  });

  it('shows once it has painted, and the keys put it away again and bring the same one back', () => {
    const { box, wins } = make();
    box.toggle();
    expect(wins[0]!.visible).toBe(false);
    wins[0]!.emit('ready-to-show');
    expect(wins[0]!.visible).toBe(true);
    box.toggle();
    expect(wins[0]!.visible).toBe(false);
    box.toggle();
    expect(wins).toHaveLength(1);
    expect(wins[0]!.visible).toBe(true);
  });

  it('grows upwards, so the line being typed stays where it is', () => {
    const { box, wins } = make();
    box.toggle();
    box.resize(300);
    expect(wins[0]!.bounds).toMatchObject({ y: 616, height: 300 });
    box.resize(50);
    expect(wins[0]!.bounds).toMatchObject({ y: 816, height: 100 });
  });

  it('a click elsewhere puts an empty box away, but not an answer', () => {
    const { box, wins } = make();
    box.toggle();
    wins[0]!.emit('ready-to-show');
    wins[0]!.emit('blur');
    expect(wins[0]!.visible).toBe(false);
    box.toggle();
    box.conversation(true);
    expect(wins[0]!.bounds.height).toBe(560);
    wins[0]!.emit('blur');
    expect(wins[0]!.visible).toBe(true);
  });

  it('comes back to the answer shortly after, and empty later', () => {
    const { box, wins, pass } = make();
    box.toggle();
    wins[0]!.emit('ready-to-show');
    box.conversation(true);
    box.toggle();
    pass(60_000);
    box.toggle();
    expect(wins[0]!.sent).not.toContain('quick:fresh');
    box.toggle();
    pass(10 * 60_000);
    box.toggle();
    expect(wins[0]!.sent).toContain('quick:fresh');
  });

  it('takes screenshots only while something can still be asked', async () => {
    const { box, wins, snip } = make();
    box.toggle();
    expect(snip.open).toBe(false);
    wins[0]!.emit('ready-to-show');
    expect(snip.open).toBe(true);
    box.conversation(true);
    expect(snip.open).toBe(false);
    box.conversation(false);
    expect(snip.open).toBe(true);
    box.toggle();
    expect(snip.open).toBe(false);
  });

  it('is not in the picture, and stays while it is taken', async () => {
    const { box, wins } = make();
    box.toggle();
    wins[0]!.emit('ready-to-show');
    const seen: number[] = [];
    const over = (y: number) =>
      box.screenshot(async (aside) => {
        const back = await aside({ x: 500, y, width: 200, height: 50 });
        wins[0]!.emit('blur');
        seen.push(wins[0]!.opacity);
        back();
        return { png: Buffer.from('x') };
      });
    await over(100);
    await over(820);
    expect(seen).toEqual([1, 0]);
    expect(wins[0]!.opacity).toBe(1);
    expect(wins[0]!.visible).toBe(true);
    expect(wins[0]!.sent.filter((c) => c === 'quick:shot')).toHaveLength(2);
  });
});
