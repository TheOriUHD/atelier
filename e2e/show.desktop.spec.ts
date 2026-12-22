import { writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir, tempRepo } from './fixtures.ts';

/** A tone of `seconds`, as a WAV file. */
function wav(hz: number, seconds: number): Buffer {
  const rate = 8000;
  const n = rate * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
  return b;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
/** A picture of one color. */
function png(rgb: [number, number, number], w = 320, h = 200): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    let c = 0xffffffff;
    for (const x of body) c = CRC[(c ^ x) & 255]! ^ (c >>> 8);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from(rgb)))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}

test('desktop Code: sounds are compared at the same moment, blind if asked, and two pictures under one slider', async () => {
  test.setTimeout(120_000);
  const repo = await tempRepo();
  await Promise.all([writeFile(join(repo, 'a.wav'), wav(330, 20)), writeFile(join(repo, 'b.wav'), wav(440, 20)), writeFile(join(repo, 'before.png'), png([200, 60, 60])), writeFile(join(repo, 'after.png'), png([60, 90, 200]))]);
  const app = await launchDesktop(await tempConfigDir({ models: { overrides: { 'fake/fake-chat:8b': { promptTier: 'full' } } } }));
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
    const show = async (input: object) => {
      await box.fill(`call Show ${JSON.stringify(input)}`);
      await box.press('Enter');
    };

    await show({ kind: 'sounds', items: [{ name: 'Low', sound: 'a.wav', note: '330 Hz' }, { name: 'High', sound: join(repo, 'b.wav') }] });
    const sounds = page.getByRole('region', { name: 'Sounds to compare' });
    await sounds.getByRole('button', { name: 'Play Low' }).click();
    await expect(sounds.getByText('0:02 / 0:20')).toBeVisible({ timeout: 10_000 });
    // The other one goes on from there, alone.
    await sounds.getByRole('button', { name: 'Play High' }).click();
    await expect(sounds.getByRole('button', { name: 'Pause High' })).toBeVisible();
    await expect(sounds.getByRole('button', { name: 'Play Low' })).toBeVisible();
    const times = await sounds.locator('audio').evaluateAll((all) => (all as HTMLAudioElement[]).map((a) => ({ at: a.currentTime, paused: a.paused })));
    expect(times[1]!.at).toBeGreaterThan(1.4);
    expect(times[0]!.paused).toBe(true);
    await sounds.screenshot({ path: 'test-results/show-sounds.png' });
    await sounds.getByRole('button', { name: 'Pause High' }).click();

    await show({ kind: 'sounds', blind: true, items: [{ name: 'Low', sound: 'a.wav' }, { name: 'High', sound: 'b.wav' }] });
    const blind = sounds.last();
    await expect(blind.getByRole('button', { name: 'Play A' })).toBeVisible();
    await expect(blind).not.toContainText(/Low|High/);
    await blind.getByRole('button', { name: 'Pick' }).first().click();
    await expect(blind).toContainText(/You picked (Low|High)\./);
    await blind.getByRole('button', { name: 'Put in my message' }).click();
    await expect(box).toHaveValue(/^Listening blind, I picked (Low over High|High over Low)\.$/);

    await show({ kind: 'pictures', compare: true, items: [{ name: 'Before', picture: 'before.png' }, { name: 'After', picture: 'after.png' }] });
    const slider = page.getByRole('slider', { name: 'Compare Before and After' });
    await expect(slider).toBeVisible();
    await slider.fill('20');
    await expect(page.getByRole('img', { name: 'After' })).toHaveCSS('clip-path', 'inset(0px 0px 0px 20%)');
    await slider.locator('..').screenshot({ path: 'test-results/show-compare.png' });
  } finally {
    await app.close();
  }
});
