import { EventEmitter } from 'node:events';
import type { BrowserWindow, Rectangle } from 'electron';
import { describe, expect, it } from 'vitest';
import { QuickBox, quickPlace, quickSize } from './quick-box.ts';

const BAR = quickSize().height;
const area = { x: 100, y: 25, width: 1440, height: 875 };

class Win extends EventEmitter {
  sent: string[] = [];
  zoom = 1;
  bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  visible = false;
  gone = false;
  webContents = Object.assign(new EventEmitter(), { send: (channel: string) => void this.sent.push(channel), getZoomFactor: () => this.zoom });
  opacity = 1;
  setOpacity = (o: number) => void (this.opacity = o);
  isDestroyed = () => this.gone;
  isVisible = () => this.visible;
  isFocused = () => this.visible;
  getBounds = () => this.bounds;
  setBounds = (b: Rectangle) => void (this.bounds = b);
  show = () => void (this.visible = true);
  focus = () => {};
  tops = 0;
  moveTop = () => void this.tops++;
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
    expect(quickPlace(area, quickSize().height)).toEqual({ x: 456, y: 808, width: 728, height: 104 });
    expect(quickPlace(area, quickSize(true).height, true)).toEqual({ x: 480, y: 832, width: 680, height: 56 });
    expect(quickPlace({ x: 0, y: 0, width: 500, height: 300 }, 560)).toEqual({ x: 0, y: 0, width: 500, height: 312 });
  });

  it('shows once the bar is drawn, and the keys put it away again and bring the same one back', () => {
    const { box, wins } = make();
    box.toggle();
    expect(wins[0]!.visible).toBe(false);
    box.resize(BAR);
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
    expect(wins[0]!.bounds).toMatchObject({ y: 612, height: 300 });
    box.resize(50);
    expect(wins[0]!.bounds).toMatchObject({ y: 808, height: 104 });
  });

  it('a click elsewhere puts an empty box away, but not an answer', () => {
    const { box, wins } = make();
    box.toggle();
    box.resize(BAR);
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
    box.resize(BAR);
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
    const { box, snip } = make();
    box.toggle();
    expect(snip.open).toBe(false);
    box.resize(BAR);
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
    box.resize(BAR);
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

  it('lies over the layer that takes the drags, and says where it is', async () => {
    const { box, wins } = make();
    box.toggle();
    box.resize(BAR);
    await Promise.resolve();
    expect(wins[0]!.tops).toBe(1);
    expect(box.covers({ x: 800, y: 850 })).toBe(true);
    expect(box.covers({ x: 800, y: 300 })).toBe(false);
    box.toggle();
    expect(box.covers({ x: 800, y: 850 })).toBe(false);
  });

  it('follows a drag, stays on the screen, and opens again where it was left', () => {
    const { box, wins } = make();
    box.toggle();
    box.resize(BAR);
    box.move({ x: 700, y: 850 });
    box.move({ x: 600, y: 450 });
    expect(wins[0]!.bounds).toEqual({ x: 356, y: 408, width: 728, height: 104 });
    box.move(null);
    // What is typed still grows upwards from there.
    box.resize(300);
    expect(wins[0]!.bounds).toMatchObject({ y: 212, height: 300 });
    box.resize(104);
    box.toggle();
    box.toggle();
    expect(wins[0]!.bounds).toEqual({ x: 356, y: 408, width: 728, height: 104 });
    // Let go outside: back in, up to its see-through margin.
    box.move({ x: 0, y: 0 });
    box.move({ x: -5000, y: -5000 });
    box.move(null);
    expect(wins[0]!.bounds).toMatchObject({ x: 76, y: 1 });
    // No room above: a list over the bar still has its full height.
    box.resize(460);
    expect(wins[0]!.bounds).toMatchObject({ y: 1, height: 460 });
  });

  it('keeps the place the system moved it to', () => {
    const { box, wins } = make();
    box.toggle();
    box.resize(BAR);
    box.conversation(true);
    wins[0]!.bounds = { ...wins[0]!.bounds, x: 300, y: 100 };
    box.conversation(false);
    expect(wins[0]!.bounds).toMatchObject({ x: 300, y: 556, height: 104 });
  });

  it('opens as tall as what is still in it', () => {
    const { box, wins } = make();
    box.toggle();
    box.resize(BAR);
    box.resize(240);
    box.toggle();
    box.toggle();
    expect(wins[0]!.bounds).toMatchObject({ y: 672, height: 240 });
  });

  it('shows neither the bar nor the hint for screenshots while its page is empty, however often the keys come', () => {
    const { box, wins, snip, pass } = make();
    box.pressed();
    wins[0]!.emit('ready-to-show');
    pass(2000);
    box.pressed();
    expect(wins[0]!.visible).toBe(false);
    expect(snip.open).toBe(false);
    box.resize(BAR);
    expect(wins).toHaveLength(1);
    expect(wins[0]!.visible).toBe(true);
    expect(snip.open).toBe(true);
  });

  it('is there at once when it was loaded ahead, and starts over when that found no bar', () => {
    const ahead = make();
    ahead.box.prepare();
    ahead.box.resize(BAR);
    expect(ahead.wins[0]!.visible).toBe(false);
    ahead.box.pressed();
    expect(ahead.wins).toHaveLength(1);
    expect(ahead.wins[0]!.visible).toBe(true);

    const stuck = make();
    stuck.box.prepare();
    stuck.pass(60_000);
    stuck.box.pressed();
    expect(stuck.wins).toHaveLength(2);
    expect(stuck.wins[0]!.gone).toBe(true);
    stuck.box.resize(BAR);
    expect(stuck.wins[1]!.visible).toBe(true);
  });

  it('keys held down count once; let go, they count again', () => {
    const { box, wins, pass } = make();
    box.prepare();
    box.resize(BAR);
    const hold = () => {
      box.pressed();
      pass(500);
      for (let i = 0; i < 20; i++) {
        box.pressed();
        pass(33);
      }
    };
    hold();
    expect(wins[0]!.visible).toBe(true);
    wins[0]!.webContents.emit('before-input-event', {}, { type: 'keyUp' });
    hold();
    expect(wins[0]!.visible).toBe(false);
    // Closed, the bar hears of no key let go.
    pass(700);
    box.pressed();
    expect(wins[0]!.visible).toBe(true);
    wins[0]!.webContents.emit('before-input-event', {}, { type: 'keyUp' });
    pass(100);
    box.pressed();
    expect(wins[0]!.visible).toBe(false);
  });

  it('is as large as its page when the app is zoomed', () => {
    const { box, wins } = make();
    box.toggle();
    wins[0]!.zoom = 1.5;
    box.resize(BAR);
    box.toggle();
    box.toggle();
    // Its lower edge keeps 12 px to the Dock, the margin around it grows along.
    expect(wins[0]!.bounds).toEqual({ x: 274, y: 768, width: 1092, height: 156 });
    box.resize(200);
    expect(wins[0]!.bounds).toMatchObject({ y: 624, height: 300 });
  });

  it('stays while its own right-click menu is open', () => {
    const { box, wins } = make();
    box.toggle();
    box.resize(BAR);
    const closed = box.menuOpen();
    wins[0]!.emit('blur');
    expect(wins[0]!.visible).toBe(true);
    closed();
    wins[0]!.emit('blur');
    expect(wins[0]!.visible).toBe(false);
  });
});
