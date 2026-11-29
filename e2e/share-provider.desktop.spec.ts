import { expect, test, type ElectronApplication } from '@playwright/test';
import { startCoopRelay } from '../packages/core/src/coop/relay-node.ts';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir } from './fixtures.ts';

/**
 * Sharing a provider between two desktops through a relay, by its screens: Share… makes the code, the other Atelier
 * redeems it under Add provider, both see the share, and ending it shows on the other side.
 */
test('two desktops: share a hosted provider with a code, redeem it, and end it', async () => {
  test.setTimeout(180_000);
  const relay = await startCoopRelay({ port: 0 });
  const env = { ATELIER_COOP_RELAY: relay.url };
  let sharer: ElectronApplication | null = null;
  let recipient: ElectronApplication | null = null;
  try {
    // A hosted provider whose one model is entered by hand (nothing here reaches the internet).
    const provider = { id: 'cloud', type: 'openai-compatible', name: 'Cloud API', baseUrl: 'https://api.example.com/v1', headers: {}, enabled: true };
    const vibe = { id: 'vibe', type: 'mistral-vibe', name: 'Vibe', baseUrl: 'https://api.mistral.ai', apiKey: 'x', headers: {}, enabled: true };
    sharer = await launchDesktop(await tempConfigDir({ profile: { name: 'Ada' }, providers: [provider, vibe], models: { overrides: { 'cloud/big-model': { manual: true, displayName: 'Big Model' } } } }), env);
    recipient = await launchDesktop(await tempConfigDir({ profile: { name: 'Ben' } }), env);
    const ada = await sharer.firstWindow();
    const ben = await recipient.firstWindow();
    await setUpLocal(ada, 'Ada');
    await setUpLocal(ben, 'Ben');

    await ada.evaluate(() => (location.hash = '#/?settings=providers'));
    const settings = ada.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: 'Cloud API options' }).click();
    await ada.getByRole('menuitem', { name: 'Share…' }).click();
    const share = ada.getByRole('dialog', { name: 'Share Cloud API' });
    await share.getByLabel('Who is it for').fill('Ben');
    await share.getByRole('button', { name: 'Make code' }).click();
    const code = (await share.getByLabel('Share code').textContent())!.trim();
    expect(code).toMatch(/^atelier-share:v1\./);
    await expect(share.getByText(/Works once, for 4:5\d more\./)).toBeVisible();
    await share.getByRole('button', { name: 'Done' }).click();
    await expect(settings.getByText('Waiting for the code')).toBeVisible();

    await ben.evaluate(() => (location.hash = '#/?settings=providers'));
    const benSettings = ben.getByRole('dialog', { name: 'Settings' });
    await benSettings.getByRole('button', { name: 'Add provider' }).click();
    await ben.getByRole('button', { name: /Shared with you/ }).click();
    await ben.getByLabel('Share code').fill(code);
    await ben.getByRole('button', { name: 'Redeem' }).click();
    await expect(benSettings.getByText('Cloud API (from Ada)')).toBeVisible({ timeout: 30_000 });
    await expect(benSettings.getByText(/From Ada · 0 tokens used/)).toBeVisible({ timeout: 30_000 });

    // Ada sees it active, connected, and ends it; Ben's row says it ended.
    await expect(settings.getByText('Active')).toBeVisible({ timeout: 15_000 });
    await settings.getByRole('button', { name: 'End' }).click();
    await ada.getByRole('button', { name: 'End share' }).click();
    await expect(settings.getByText('Ended', { exact: true })).toBeVisible();
    await expect(benSettings.getByText(/Ended: The person who shared it ended it\./)).toBeVisible({ timeout: 30_000 });

    // A plan can be shared too, but not without saying yes to the warning about its terms.
    await ada.evaluate(() => (location.hash = '#/?settings=providers'));
    await settings.getByRole('button', { name: 'Vibe options' }).click();
    await ada.getByRole('menuitem', { name: 'Share…' }).click();
    const planShare = ada.getByRole('dialog', { name: 'Share Vibe' });
    await expect(planShare.getByRole('note')).toContainText('could limit or close your account');
    await expect(planShare.getByRole('button', { name: 'Make code' })).toBeDisabled();
    await planShare.getByRole('checkbox', { name: 'I understand and want to share it' }).click();
    await expect(planShare.getByRole('button', { name: 'Make code' })).toBeEnabled();
  } finally {
    await sharer?.close();
    await recipient?.close();
    await relay.close();
  }
});
