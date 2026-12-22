import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir, tempRepo } from './fixtures.ts';

test('desktop Code: the assistant opens and reads a terminal and a browser page, and a link in a reply brings each up', async () => {
  test.setTimeout(120_000);
  const site = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Garage</title><h1>CPU load 53</h1>'));
  await new Promise<void>((ready) => site.listen(0, '127.0.0.1', ready));
  const address = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const repo = await tempRepo();
  const app = await launchDesktop(await tempConfigDir());
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
    }, repo);
    const page = await app.firstWindow();
    await setUpLocal(page);
    await page.getByRole('radio', { name: 'Code' }).click();
    await page.getByRole('button', { name: 'No folder', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open folder…' }).click();
    await page.getByRole('button', { name: 'Trust workspace' }).click();
    await expect(page.getByRole('button', { name: basename(repo) })).toBeVisible();
    const box = page.getByRole('textbox', { name: 'Message', exact: true });
    const say = async (text: string) => {
      await box.fill(text);
      await box.press('Enter');
    };
    const results = page.getByText(/^Tool result: /);
    /** The whole last reply: what was read is a paragraph of its own. */
    const reply = () => results.last().locator('..');

    // The first message makes the session; from then on its window answers for its panes.
    await say('hello');
    await expect(page.getByText('You said: hello', { exact: true })).toBeVisible();

    await say('call Panes {"action":"open_terminal","title":"Deck"}');
    await expect(results.last()).toContainText('Opened a terminal');
    const opened = (await results.last().textContent())!;
    const terminalName = /terminal\/[a-z0-9]{4}/.exec(opened)![0];
    const terminal = page.getByRole('group', { name: 'Deck' });
    await expect(terminal).toBeVisible();

    // What the person does there is read back.
    await terminal.click();
    await page.keyboard.type('echo seen-$((40+2))');
    await page.keyboard.press('Enter');
    await expect(terminal.locator('.xterm-rows')).toContainText('seen-42', { timeout: 20_000 });
    await say('call Panes {"action":"read","pane":"terminal","lines":2}');
    await expect(reply()).toContainText('seen-42');

    // A page in the Browser pane: its words, and a picture.
    await say(`call Preview {"page":"${address}"}`);
    await expect(results.last()).toContainText('in the browser pane');
    await expect(page.getByRole('button', { name: 'Garage', exact: true })).toBeVisible();
    await say('call Panes {"action":"read","pane":"browser"}');
    await expect(reply()).toContainText('CPU load 53');
    await say('call Panes {"action":"screenshot","pane":"browser"}');
    await expect(results.last()).toContainText(/link: Garage · \d{3,}×\d{3,}/);

    // The page sets no background: its picture is white with the words on it, not black.
    const thumbnail = await page.getByRole('main').locator('img').last().screenshot();
    const light = await app.evaluate(({ nativeImage }, png) => {
      const pixels = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).toBitmap();
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 4) sum += pixels[i]!;
      return sum / (pixels.length / 4);
    }, thumbnail.toString('base64'));
    expect(light).toBeGreaterThan(200);

    // A second terminal hides the first; the link brings the first back. The scripted model repeats the message.
    await page.getByRole('button', { name: 'New terminal' }).click();
    await expect(terminal).toBeHidden();
    await say(`See [Deck](#pane/${terminalName})`);
    const link = page.getByRole('link', { name: 'Deck', exact: true }).last();
    await expect(link).toBeVisible();
    await page.waitForTimeout(800);
    await page.screenshot({ path: process.env.PANE_SHOT ?? 'test-results/pane-links.png' });
    await link.click();
    await expect(terminal).toBeVisible();

    // Closed since: it says so rather than opening another.
    await page.getByRole('button', { name: 'Close Deck' }).click();
    await link.click();
    await expect(page.getByText('This terminal is closed.')).toBeVisible();
  } finally {
    await app.close();
    site.close();
  }
});

test('desktop Code: the assistant runs a command in a terminal, leaves its password prompt to the person, and hears how it and a Play button’s command end', async () => {
  test.setTimeout(120_000);
  const repo = await tempRepo();
  // Reads a line unseen, as sudo does.
  await writeFile(join(repo, 'ask.sh'), 'stty -echo; printf "Password:"; read secret; stty echo; echo; echo "unlocked-$((40+2))"\n');
  const app = await launchDesktop(await tempConfigDir());
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
    }, repo);
    const page = await app.firstWindow();
    await setUpLocal(page);
    await page.getByRole('radio', { name: 'Code' }).click();
    await page.getByRole('button', { name: 'No folder', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open folder…' }).click();
    await page.getByRole('button', { name: 'Trust workspace' }).click();
    await expect(page.getByRole('button', { name: basename(repo) })).toBeVisible();
    const box = page.getByRole('textbox', { name: 'Message', exact: true });

    // In the session's very first message, and approved like any command.
    await box.fill('call Bash {"command":"sh ask.sh","terminal":"Unlock"}');
    await box.press('Enter');
    await page.getByRole('button', { name: /^Allow( once)?\b/ }).first().click();
    const result = page.getByText(/^Tool result: /).last().locator('..');
    await expect(result).toContainText('It is asking for a password', { timeout: 30_000 });
    const terminal = page.getByRole('group', { name: 'Unlock' });
    await expect(terminal.locator('.xterm-rows')).toContainText('Password:');

    // The link puts the person in the terminal, ready to type.
    await page.getByRole('link', { name: 'Unlock', exact: true }).last().click();
    await page.keyboard.type('hunter2');
    await page.keyboard.press('Enter');
    await expect(terminal.locator('.xterm-rows')).toContainText('unlocked-42');
    await expect(page.getByText(/Unlock finished/).or(page.getByText(/heard from the terminal/i)).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: process.env.TERMINAL_SHOT ?? 'test-results/terminal-news.png' });
    expect(await page.getByRole('main').innerText()).not.toContain('hunter2');

    // The Play button's command: its end reaches the assistant too.
    await box.fill('shellblock please');
    await box.press('Enter');
    await page.getByRole('button', { name: 'Run in terminal' }).click();
    await expect(terminal.locator('.xterm-rows')).toContainText('from-the-block', { timeout: 20_000 });
// Its news joins the reply: the row names the command that ended.
    await expect(async () => {
      for (const summary of await page.getByRole('button', { name: /heard from the terminal/i, expanded: false }).all()) await summary.click();
      await expect(page.getByText('echo from-the-block', { exact: true }).last()).toBeVisible({ timeout: 500 });
      await expect(page.getByText(/finished · echo from-the-block/)).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await page.screenshot({ path: (process.env.TERMINAL_SHOT ?? 'test-results/terminal-news.png').replace('.png', '-play.png') });
  } finally {
    await app.close();
  }
});
