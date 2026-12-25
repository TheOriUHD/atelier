import { chromium, expect, test, type Page } from '@playwright/test';

// What makes several chats and devices easy to live with. A second browser window stands for the person's other device:
// it has the same account and its own storage.

const boxOf = (page: Page) => page.getByRole('textbox', { name: 'Message' });
const shots = process.env.ATELIER_SHOTS;
const shot = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: `${shots}/${name}.png` })));

async function ask(page: Page, text: string, replies = 1) {
  await boxOf(page).fill(text);
  await boxOf(page).press('Enter');
  await expect(page).toHaveURL(/#\/chat\//);
  await expect(page.getByRole('button', { name: 'just now' })).toHaveCount(replies * 2, { timeout: 20_000 });
}

test('an unsent message is on the other device, and gone there once it was sent', async ({ page, browser }) => {
  const other = await (await browser.newContext({ storageState: await page.context().storageState() })).newPage();
  await other.goto('/');
  await page.goto('/');
  await boxOf(other).fill('');
  await boxOf(page).fill('plan the summer');
  await expect(boxOf(other)).toHaveValue('plan the summer', { timeout: 5000 });
  await boxOf(other).fill('plan the summer in Rome');
  await expect(boxOf(page)).toHaveValue('plan the summer in Rome', { timeout: 5000 });
  await boxOf(page).press('Enter');
  await expect(page).toHaveURL(/#\/chat\//);
  await expect(boxOf(other)).toHaveValue('', { timeout: 5000 });
  await other.context().close();
});

test('a chat opens where it was last read, on another device, under a New line', async ({ page, browser }) => {
  await page.goto('/');
  await ask(page, 'markdown please');
  const chat = page.url().split('/').at(-1)!;
  // Read to its end here.
  await page.waitForTimeout(1200);
  const other = await (await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 1000, height: 520 } })).newPage();
  await other.goto(`/#/chat/${chat}`);
  await expect(boxOf(other)).toBeVisible();
  await expect(other.locator('[data-new-line]')).toHaveCount(0);
  await other.goto('/');
  // While this device looks elsewhere, the other one goes on.
  await page.goto('/#/customize');
  await expect(page.getByRole('heading', { name: 'Customize' })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('read', 'no'));
  await other.goto(`/#/chat/${chat}`);
  await other.waitForTimeout(900);
  await boxOf(other).fill('cited please\n\n' + 'more\n\n'.repeat(12));
  await boxOf(other).press('Enter');
  // It leaves before the reply is there.
  await other.waitForTimeout(150);
  await other.goto('/#/customize');
  await page.waitForTimeout(3500);
  await page.goto(`/#/chat/${chat}`);
  const line = page.locator('[data-new-line]');
  await expect(line).toBeVisible();
  await shot(page, 'new-line');
  await other.context().close();
});

test('coming back to a chat at work, the New line stands between its steps', async ({ page }) => {
  await page.goto('/');
  await boxOf(page).fill(`pace 1500\n${['one', 'two', 'three', 'four', 'five', 'six'].map((q) => `call ChatSearch {"query":"${q}"}`).join('\n')}`);
  await boxOf(page).press('Enter');
  await expect(page).toHaveURL(/#\/chat\//);
  const look = (state: 'hidden' | 'visible') =>
    page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  const line = page.locator('[data-new-line]');
  // Two steps are seen, then the window is covered while more come.
  await page.waitForTimeout(3800);
  await expect(line).toHaveCount(0);
  await look('hidden');
  await page.waitForTimeout(2200);
  await look('visible');
  await expect(line).toBeVisible();
  await expect(page.getByRole('button', { name: /^Stop/ })).toBeVisible();
  // Inside the reply: something of it above the line, something below.
  expect(await line.evaluate((el) => [!!el.previousElementSibling, !!el.nextElementSibling])).toEqual([true, true]);
  await shot(page, 'new-line-working');
});

test('the message box covers the text that goes behind it, evenly on both sides', async ({ baseURL, storageState }) => {
  // With scrollbars that take room, as on Windows or with a mouse on a Mac: Playwright hides them otherwise.
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    const page = await (await browser.newContext({ ...(baseURL ? { baseURL } : {}), ...(storageState ? { storageState } : {}) })).newPage();
    await page.goto('/');
    await ask(page, 'markdown please');
    await expect(page).toHaveTitle('Sorting algorithms compared — Atelier');
    for (const width of [1600, 1280, 1000, 800, 600, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const { past, scrollbar } = await page.evaluate(() => {
        const turns = document.querySelector<HTMLElement>('[data-transcript-turns]')!;
        const scroller = turns.closest<HTMLElement>('.transcript-scroller')!;
        const style = getComputedStyle(turns);
        const text = turns.getBoundingClientRect();
        const box = document.querySelector('.composer-dock .rounded-composer')!.getBoundingClientRect();
        return {
          past: [text.left + parseFloat(style.paddingLeft) - box.left, box.right - (text.right - parseFloat(style.paddingRight))] as const,
          scrollbar: scroller.offsetWidth - scroller.clientWidth,
        };
      });
      if (process.env.ATELIER_SHOTS) console.log(width, past, scrollbar);
      expect(Math.min(...past), `${width}px`).toBeGreaterThanOrEqual(8);
      expect(Math.abs(past[0] - past[1]), `${width}px`).toBeLessThanOrEqual(1);
      // The buttons under the box keep clear of the window's edge; they once stuck out of their row and touched it.
      const gap = await page.evaluate(() => innerHeight - Math.max(...[...document.querySelectorAll('.composer-dock button')].map((b) => b.getBoundingClientRect().bottom)));
      if (process.env.ATELIER_SHOTS) console.log('below the buttons', gap);
      expect(gap, `${width}px`).toBeGreaterThanOrEqual(10);
      if (process.env.ATELIER_SHOTS && [1280, 390].includes(width)) await page.screenshot({ path: `${process.env.ATELIER_SHOTS}/composer-${width}.png` });
    }
  } finally {
    await browser.close();
  }
});

test('the browser tab is called like the chat', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Atelier');
  await ask(page, 'markdown please');
  await expect(page).toHaveTitle('Sorting algorithms compared — Atelier');
  await page.goto('/#/customize');
  await expect(page).toHaveTitle('Customize — Atelier');
  await page.goto('/#/');
  await expect(page).toHaveTitle('Atelier');
});

test('finds text in the chat and steps through it; Esc puts it away', async ({ page }) => {
  await page.goto('/');
  await ask(page, 'markdown please');
  await page.keyboard.press('ControlOrMeta+f');
  const bar = page.getByRole('search');
  await bar.getByRole('textbox').fill('markdown');
  await expect(bar).toContainText(/\d+ of \d+/);
  expect(await page.evaluate(() => CSS.highlights.has('atelier-find-current'))).toBe(true);
  await shot(page, 'find');
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  expect(await page.evaluate(() => CSS.highlights.size)).toBe(0);
});

test('a chat put away leaves the list, waits under Coming back, and comes back', async ({ page }) => {
  await page.goto('/');
  await ask(page, 'the tax return');
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' });
  const id = page.url().split('/').at(-1)!;
  const row = sidebar.locator(`a[href*="${id}"]`);
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remind me' }).hover();
  await shot(page, 'remind');
  await page.getByRole('menuitem', { name: /Tomorrow morning/ }).click();
  await expect(row).toHaveCount(0);
  await sidebar.getByRole('button', { name: /Coming back/ }).click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('tomorrow');
  await shot(page, 'coming-back');
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remind me' }).hover();
  await page.getByRole('menuitem', { name: 'Bring back now' }).click();
  await expect(sidebar.getByRole('button', { name: /Coming back/ })).toHaveCount(0);
  await expect(row).toHaveCount(1);
});

test('a message kept as a prompt is a few letters away in every box', async ({ page }) => {
  await page.goto('/');
  await ask(page, 'Check this text for typos and nothing else');
  await page.getByText('Check this text for typos and nothing else').last().hover();
  await page.getByRole('button', { name: 'Save as prompt' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Save prompt' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Typos');
  await shot(page, 'save-prompt');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.goto('/');
  await boxOf(page).pressSequentially('/typ');
  await expect(page.getByRole('option', { name: /Typos/ })).toBeVisible();
  await shot(page, 'slash');
  await boxOf(page).press('Enter');
  await expect(boxOf(page)).toHaveValue('Check this text for typos and nothing else');
  await boxOf(page).fill('');
  await page.goto('/#/customize?tab=prompts');
  await shot(page, 'prompts');
  await page.getByRole('button', { name: 'Remove Typos' }).click();
  await expect(page.getByText('No saved prompts yet.')).toBeVisible();
});

test('goes to the next chat that needs you', async ({ page, browser }) => {
  await page.goto('/');
  await boxOf(page).fill('slow please');
  await boxOf(page).press('Enter');
  await expect(page).toHaveURL(/#\/chat\//);
  const chat = page.url();
  await page.goto('/#/customize');
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' });
  await expect(sidebar.locator(`a[href*="${chat.split('/').at(-1)}"]`).getByRole('img')).toHaveCount(1, { timeout: 20_000 });
  await page.waitForTimeout(4000);
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+j');
    await expect(page).toHaveURL(/#\/chat\//, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  void browser;
});
