import { expect, test, type Page } from '@playwright/test';

// The conversation's scrolling: a sent message is glided to at once and evenly, a reader further up stays put, and no
// empty space stays under a reply that is still running.

/** Records the conversation's scroll position in every frame, with the greatest it could have. */
async function record(page: Page) {
  await page.evaluate(() => {
    const el = document.querySelector('[data-transcript-turns]')!.parentElement!;
    const w = window as unknown as { frames: { t: number; top: number; end: number }[] };
    w.frames = [];
    const start = performance.now();
    const step = () => {
      w.frames.push({ t: performance.now() - start, top: el.scrollTop, end: el.scrollHeight - el.clientHeight });
      if (performance.now() - start < 2500) requestAnimationFrame(step);
    };
    step();
  });
}
const frames = (page: Page) => page.evaluate(() => (window as unknown as { frames: { t: number; top: number; end: number }[] }).frames);

/** What the page can still scroll below the last line of the conversation, in pixels: its own padding only, normally. */
const gap = (page: Page) =>
  page.evaluate(() => {
    const body = document.querySelector('[data-transcript-turns]')!;
    const last = [...body.children].filter((c) => c.getBoundingClientRect().height > 0).at(-1)!;
    return body.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
  });

async function longChat(page: Page) {
  await page.goto('/');
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('markdown please');
  await box.press('Enter');
  await expect(page.getByRole('button', { name: 'just now' })).toHaveCount(2, { timeout: 20_000 });
  await box.fill('cited please');
  await box.press('Enter');
  await expect(page.getByRole('button', { name: 'just now' })).toHaveCount(4, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  return box;
}

test('a sent message is glided to at once, without a jump', async ({ page }) => {
  const box = await longChat(page);
  await box.fill('slow please\n\nwith a few\n\nmore lines\n\nto it');
  await record(page);
  await box.press('Enter');
  await page.waitForTimeout(2700);
  const seen = await frames(page);
  const from = seen[0]!.top;
  const grown = seen.findIndex((f) => f.end > seen[0]!.end + 40);
  const moved = seen.findIndex((f) => f.top > from + 2);
  expect(grown).toBeGreaterThan(0);
  // On its way within a few frames of the message being there, and at the end in the end.
  expect(seen[moved]!.t - seen[grown]!.t).toBeLessThan(120);
  const last = seen.at(-1)!;
  expect(last.end - last.top).toBeLessThan(2);
  // No single frame covers most of the way.
  const steps = seen.slice(1).map((f, i) => f.top - seen[i]!.top);
  expect(Math.max(...steps)).toBeLessThan((last.top - from) * 0.6);
  expect(Math.min(...steps)).toBeGreaterThan(-3);
  await page.getByRole('button', { name: /Stop/ }).click();
  await expect(page.getByRole('button', { name: /Stop/ })).toHaveCount(0);
});

test('over a slow connection a sent message is there once, and the page never goes past the end and back', async ({ page }) => {
  // Everything takes 90 ms each way, as to a server further off: the message shows in the conversation before its send is answered.
  await page.addInitScript(() => {
    const socket = WebSocket.prototype;
    const send = socket.send;
    socket.send = function (data) {
      setTimeout(() => send.call(this, data), 90);
    };
    const { get, set } = Object.getOwnPropertyDescriptor(socket, 'onmessage')!;
    Object.defineProperty(socket, 'onmessage', {
      configurable: true,
      get,
      set(this: WebSocket, handler: ((e: MessageEvent) => void) | null) {
        set!.call(this, handler && ((e: MessageEvent) => setTimeout(() => handler.call(this, e), 90)));
      },
    });
  });
  const box = await longChat(page);
  await box.fill('Name a fruit');
  await record(page);
  await box.press('Enter');
  await page.waitForTimeout(2700);
  const seen = await frames(page);
  const steps = seen.slice(1).map((f, i) => f.top - seen[i]!.top);
  expect(Math.min(...steps)).toBeGreaterThan(-3);
  // The page's length says the same: it never held the message twice.
  expect(Math.max(...seen.map((f) => f.end))).toBeLessThan(seen.at(-1)!.end + 3);
  expect(seen.at(-1)!.end - seen.at(-1)!.top).toBeLessThan(2);
});

test('a reader far up stays there when they send, and the arrow brings them down', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 500 });
  const box = await longChat(page);
  const scroller = page.locator('[data-transcript-turns]').locator('..');
  await scroller.hover();
  await page.mouse.wheel(0, -5000);
  await expect(page.getByRole('button', { name: 'Scroll to bottom' })).toBeVisible();
  const at = await scroller.evaluate((el) => el.scrollTop);
  await box.fill('Name a fruit');
  await box.press('Enter');
  await expect(page.getByText('You said: Name a fruit', { exact: true })).toBeAttached();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeCloseTo(at, 0);
  await page.getByRole('button', { name: /Scroll to bottom/ }).click();
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
});

test('closing something tall while a reply runs leaves no empty space under it', async ({ page }) => {
  const box = await longChat(page);
  await box.fill('slow please');
  await box.press('Enter');
  await expect(page.getByText(/Counting slowly/)).toBeVisible();
  await page.waitForTimeout(1500);
  const before = await gap(page);
  // Stands in for a card of steps: the reply's own block grows, then shrinks by itself.
  const tall = (px: number) => page.evaluate((h) => {
    const turn = document.querySelector('[data-transcript-turns]')!.children[0] as HTMLElement;
    turn.style.paddingBottom = `${h}px`;
  }, px);
  await tall(300);
  await page.waitForTimeout(200);
  await tall(0);
  await page.waitForTimeout(1000);
  await expect(page.getByRole('button', { name: /Stop/ })).toBeVisible();
  expect(Math.abs((await gap(page)) - before)).toBeLessThan(8);
  // The model answers one at a time: don't keep the next test waiting.
  await page.getByRole('button', { name: /Stop/ }).click();
  await expect(page.getByRole('button', { name: /Stop/ })).toHaveCount(0);
});

test('a narrower, then wider conversation (a pane opened and closed) while a reply runs keeps no empty space', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 700 });
  const box = await longChat(page);
  await box.fill('slow please');
  await box.press('Enter');
  await expect(page.getByText(/Counting slowly/)).toBeVisible();
  await page.waitForTimeout(1000);
  const before = await gap(page);
  await page.setViewportSize({ width: 520, height: 700 });
  await page.waitForTimeout(700);
  await page.setViewportSize({ width: 1300, height: 700 });
  await page.waitForTimeout(300);
  await expect(page.getByRole('button', { name: /Stop/ })).toBeVisible();
  expect(Math.abs((await gap(page)) - before)).toBeLessThan(8);
  await page.getByRole('button', { name: /Stop/ }).click();
  await expect(page.getByRole('button', { name: /Stop/ })).toHaveCount(0);
});
