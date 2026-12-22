import { expect, test, type Page } from '@playwright/test';

/** The cards `Show` puts into a reply, those that need no network: a quiz and a timer, and a visual that answers back. */
async function send(page: Page, tool: string, input: object) {
  await page.goto('/');
  // The model with the full prompt: a small one isn't given `Show`.
  await page.getByRole('button', { name: 'fake-chat:8b' }).click();
  await page.getByRole('menuitemradio', { name: /^fake-eyes:8b/ }).click();
  await page.keyboard.press('Escape');
  const box = page.getByRole('textbox', { name: /message|reply/i }).first();
  await box.fill(`call ${tool} ${JSON.stringify(input)}`);
  await box.press('Enter');
}
const box = (page: Page) => page.getByRole('textbox', { name: /message|reply/i }).first();

test('a quiz tells each answer, keeps the score, and puts the result into the message box without sending it', async ({ page }) => {
  await send(page, 'Show', { kind: 'quiz', title: 'Capitals', items: [
    { name: 'What is the capital of Slovenia?', options: ['Bratislava', 'Ljubljana', 'Zagreb'], answer: 1, why: 'Bratislava is the capital of Slovakia.', hint: 'It starts with L.' },
    { name: 'What is the capital of Latvia?', options: ['Riga', 'Vilnius'], answer: 0 },
  ] });
  const quiz = page.getByRole('region', { name: 'Quiz' });
  await expect(quiz.getByText('What is the capital of Slovenia?')).toBeVisible();
  await quiz.getByRole('button', { name: 'Hint' }).click();
  await expect(quiz.getByText('It starts with L.')).toBeVisible();
  await quiz.getByRole('button', { name: /Bratislava/ }).click();
  await expect(quiz.getByText('It’s Ljubljana.')).toBeVisible();
  await quiz.screenshot({ path: 'test-results/show-quiz.png' });
  await quiz.getByRole('button', { name: 'Next' }).click();
  await quiz.getByRole('button', { name: /Riga/ }).click();
  await quiz.getByRole('button', { name: 'See result' }).click();
  const result = page.getByRole('region', { name: 'Quiz result' });
  await expect(result.getByText('1 of 2 right')).toBeVisible();
  await result.getByRole('button', { name: 'Put result in my message' }).click();
  await expect(box(page)).toHaveText(/I got 1 of 2 right in “Capitals”.*I said Bratislava; it is Ljubljana\./s);
  await expect(page.getByText('I got 1 of 2 right')).toHaveCount(1);
});

test('a timer runs through its steps, pauses, and goes on while another chat is open', async ({ page }) => {
  await send(page, 'Show', { kind: 'timer', items: [{ name: 'Squats', seconds: 40, note: 'Knees out.' }, { name: 'Rest', seconds: 20 }] });
  const timer = page.getByRole('region', { name: 'Timer' });
  await expect(timer.getByRole('timer')).toHaveText('0:40');
  await timer.getByRole('button', { name: 'Start' }).click();
  await expect(timer.getByRole('timer')).toHaveText('0:38', { timeout: 4000 });
  await timer.screenshot({ path: 'test-results/show-timer.png' });
  await timer.getByRole('button', { name: 'Next step' }).click();
  await expect(timer.getByText('Rest', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^New/ }).first().click();
  await expect(timer).toHaveCount(0);
  await page.waitForTimeout(1500);
  await page.goBack();
  await expect(timer.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(timer.getByRole('timer')).toHaveText(/0:1[0-8]/);
  await timer.getByRole('button', { name: 'Pause' }).click();
  await expect(timer.getByRole('button', { name: 'Resume' })).toBeVisible();
});

test('a button in an inline visual puts its words into the message box, a script on its own does not', async ({ page }) => {
  await send(page, 'inline_visual', { title: 'Pick a plan', description: 'Two plans.', html: '<button id="b">Put plan B in my message</button><script>setTimeout(()=>atelier.ask("on its own"),50);document.getElementById("b").onclick=()=>atelier.ask("I would take plan B")</script>' });
  const visual = page.getByRole('region', { name: 'Pick a plan' });
  await visual.frameLocator('iframe').getByRole('button').click();
  await expect(box(page)).toHaveText('I would take plan B');
});
