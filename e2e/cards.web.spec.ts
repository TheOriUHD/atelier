import { expect, test, type Page } from '@playwright/test';

/** Cards to do something with: a recipe to cook along, something to hear, options to look at, a watched value, practice. */
async function send(page: Page, tool: string, input: object) {
  await page.goto('/');
  await page.getByRole('button', { name: 'fake-chat:8b' }).click();
  await page.getByRole('menuitemradio', { name: /^fake-eyes:8b/ }).click();
  await page.keyboard.press('Escape');
  const box = page.getByRole('textbox', { name: /message|reply/i }).first();
  await box.fill(`call ${tool} ${JSON.stringify(input)}`);
  await box.press('Enter');
}

test('a recipe counts its amounts for more people, and cooks along with a timer that goes on', async ({ page }) => {
  await send(page, 'Show', { kind: 'recipe', title: 'Lemon rice', servings: 2, items: [{ name: 'Rice', amount: 150, unit: 'g' }, { name: 'Lemon', amount: 0.5 }, { name: 'Salt' }], steps: [{ text: 'Bring a pot of salted water to the boil.' }, { text: 'Boil the rice.', seconds: 600 }, { text: 'Stir in the lemon and serve.' }] });
  const card = page.getByRole('region', { name: 'Recipe' });
  await expect(card.getByText('150 g')).toBeVisible();
  await card.getByRole('button', { name: 'More servings' }).click();
  await expect(card.getByText('225 g')).toBeVisible();
  await expect(card.getByText('¾')).toBeVisible();
  await card.screenshot({ path: 'test-results/cards-recipe.png' });
  await card.getByRole('button', { name: 'Start cooking' }).click();
  const cook = page.getByRole('dialog', { name: 'Lemon rice' });
  await cook.getByRole('button', { name: 'Next step' }).click();
  await cook.getByRole('button', { name: /Step 2 timer/ }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/cards-cook.png' });
  await page.keyboard.press('ArrowRight');
  await expect(cook.getByText('Stir in the lemon and serve.')).toBeVisible();
  await expect(cook.getByRole('button', { name: /Step 2 timer, 9:\d\d left: pause/ })).toBeVisible();
  await cook.getByRole('button', { name: 'Done' }).click();
  await expect(cook).toHaveCount(0);
});

test('chapters to listen to', async ({ page }) => {
  await send(page, 'Show', { kind: 'listen', title: 'Why the sky is blue', items: [{ name: 'Sunlight', text: 'Sunlight looks white. It is made of many colours.' }, { name: 'The air', text: 'Air scatters blue light most.' }] });
  const card = page.getByRole('region', { name: 'Listen' });
  await expect(card.getByText('2 chapters, about 1 min')).toBeVisible();
  await expect(card.getByRole('button', { name: /Sunlight/ })).toBeVisible();
  await card.screenshot({ path: 'test-results/cards-listen.png' });
});

test('options are chosen by looking at them, and the assistant goes on', async ({ page }) => {
  const logo = (fill: string, r: number) => `<svg viewBox="0 0 100 100"><rect x="15" y="15" width="70" height="70" rx="${r}" fill="${fill}"/></svg>`;
  await send(page, 'AskUser', { questions: [{ question: 'Which logo?', header: 'Logo', multiSelect: false, options: [
    { label: 'Square', description: 'Calm', svg: logo('#c2410c', 4) }, { label: 'Round', description: 'Friendly', svg: logo('#0f766e', 35) }, { label: 'Palette', description: 'Colours only', colors: ['#c2410c', '#0f766e', '#1e293b'] },
  ] }] });
  const round = page.getByText('Round', { exact: true });
  await expect(round).toBeVisible();
  await expect.poll(() => page.locator('img[src^="data:image/svg"]').evaluateAll((all) => all.map((i) => (i as HTMLImageElement).naturalWidth > 0))).toEqual([true, true]);
  await round.click();
  await page.screenshot({ path: 'test-results/cards-pick.png' });
  await page.getByRole('button', { name: /^Submit/ }).click();
  await expect(page.getByText(/"Which logo\?" = "Round"/)).toBeVisible();
});

test('a missed question comes back on the Scheduled page', async ({ page }) => {
  await send(page, 'Show', { kind: 'quiz', title: 'Capitals', items: [{ name: 'Capital of Latvia?', options: ['Riga', 'Vilnius'], answer: 0 }] });
  await page.getByRole('region', { name: 'Quiz' }).getByRole('button', { name: /Vilnius/ }).click();
  await page.getByRole('button', { name: 'See result' }).click();
  await page.getByRole('button', { name: 'Ask me these again' }).click();
  await expect(page.getByText('They come back tomorrow')).toBeVisible();
  await page.getByRole('link', { name: 'Scheduled' }).click();
  await expect(page.getByText(/^1 question, next/)).toBeVisible();
});
