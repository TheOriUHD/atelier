import { expect, test, type Page } from '@playwright/test';

/** Scheduled work: asked for in a chat, changed where it stands, run, and told to the person. */
async function ask(page: Page, input: object) {
  await page.goto('/');
  // The model with the full prompt: a small one can't schedule.
  await page.getByRole('button', { name: 'fake-chat:8b' }).click();
  await page.getByRole('menuitemradio', { name: /^fake-eyes:8b/ }).click();
  await page.keyboard.press('Escape');
  const box = page.getByRole('textbox', { name: /message|reply/i }).first();
  await box.fill(`call Schedule ${JSON.stringify(input)}`);
  await box.press('Enter');
}

test('a task asked for in a chat shows as a card, runs in a chat of its own, and is managed on its page', async ({ page }) => {
  await ask(page, { action: 'create', kind: 'task', title: 'Morning briefing', prompt: 'Sum up the news', time: '07:00' });
  await expect(page.getByText(/Every day at 7:00/)).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: 'test-results/scheduled-card.png' });
  await page.getByRole('button', { name: 'Options for Morning briefing' }).last().click();
  await page.getByRole('menuitem', { name: 'Run now' }).click();
  // In front, the result comes as a toast that leads to its chat.
  await page.getByRole('button', { name: 'Open', exact: true }).click({ timeout: 15_000 });
  await expect(page.getByText('Sum up the news', { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel('Sent by itself: Morning briefing, run 1')).toBeVisible();

  await page.getByRole('link', { name: 'Scheduled' }).click();
  await expect(page.getByRole('heading', { name: 'Scheduled', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Options for Morning briefing' }).click();
  await page.getByRole('menuitem', { name: 'Pause' }).click();
  await expect(page.getByText(/· Paused/)).toBeVisible();

  await page.getByRole('button', { name: /^Weekly review/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Title')).toHaveValue('Weekly review');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/scheduled-dialog.png' });
  await dialog.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/^Every Friday at 5:00/)).toBeVisible();
  await page.screenshot({ path: 'test-results/scheduled-page.png' });
  for (const title of ['Morning briefing', 'Weekly review']) {
    await page.getByRole('button', { name: `Options for ${title}` }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(page.getByRole('button', { name: `Options for ${title}` })).toHaveCount(0);
  }
});

test('a reminder comes back to its chat at its time', async ({ page }) => {
  test.setTimeout(110_000);
  await ask(page, { action: 'create', kind: 'reminder', title: 'Take the pizza out', in_minutes: 0.1 });
  await expect(page.getByRole('button', { name: 'Options for Take the pizza out' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Reminder', { exact: true })).toBeVisible({ timeout: 75_000 });
  await page.screenshot({ path: 'test-results/scheduled-reminder.png' });
  await page.getByRole('button', { name: 'Options for Take the pizza out' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
});

test('a pushed notification shows with no window in front, and not with Atelier in front', async ({ page, context }) => {
  test.skip(!!process.env.CI, 'Playwright’s Chromium shows no notifications; Chrome, used outside CI, does.');
  await context.grantPermissions(['notifications']);
  await page.goto('/');
  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && resolve(e.registrations[0].registrationId)));
  await cdp.send('ServiceWorker.enable');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
  });
  const push = (title: string) => registration.then((registrationId) => cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(page.url()).origin, registrationId, data: JSON.stringify({ id: title, title, body: 'Three things happened.', sessionId: 'abc', mode: 'chat' }) }));
  const [worker] = context.serviceWorkers();
  const shown = () => worker!.evaluate(async () => (await (self as unknown as { registration: ServiceWorkerRegistration }).registration.getNotifications()).map((n) => ({ title: n.title, body: n.body, data: n.data as unknown })));
  // The page in front says it itself.
  await push('Seen already');
  await page.waitForTimeout(500);
  expect(await shown()).toEqual([]);
  // Atelier's page closed.
  const origin = new URL(page.url()).origin;
  await page.goto('about:blank');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: await registration, data: JSON.stringify({ id: 'n1', title: 'AI news', body: 'Three things happened.', sessionId: 'abc', mode: 'chat' }) });
  await expect.poll(shown).toEqual([{ title: 'AI news', body: 'Three things happened.', data: { sessionId: 'abc', mode: 'chat' } }]);
});

test('a watch looks at once', async ({ page }) => {
  await ask(page, { action: 'create', kind: 'watch', title: 'Match', prompt: 'call Schedule {"action":"report","value":"2 : 1","note":"67th minute"}', every_minutes: 5 });
  await expect(page.getByText('2 : 1', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'test-results/scheduled-live.png' });
  await page.getByRole('button', { name: 'Options for Match' }).last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
});
