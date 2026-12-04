/**
 * The microphone in the browser extension's side panel. A side panel (Chrome) or sidebar (Firefox) can't show the
 * browser's "Allow the microphone?" question, so the panel opens the extension's microphone page (microphone.html,
 * microphone-page.ts) in a tab, which asks; once the extension is allowed, the panel's dictation hears.
 */
import { extensionApi, inExtension } from './link.ts';

/** Whether the extension may use the microphone: 'granted', 'denied', 'prompt', or 'unknown' when the browser can't say. */
export async function panelMicrophoneState(): Promise<PermissionState | 'unknown'> {
  try {
    return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state;
  } catch {
    return 'unknown';
  }
}

/** Opens the extension's microphone page in a tab next to the person's, where the browser asks. */
export function askForPanelMicrophone(): void {
  if (!inExtension) return;
  const api = extensionApi();
  void api.tabs.create({ url: api.runtime.getURL('microphone.html'), active: true }).catch(() => undefined);
}

/**
 * Before dictating in the panel: true when the microphone is allowed (or the browser can't tell: then the browser
 * itself answers). Otherwise opens the microphone page and says false.
 */
export async function panelMicrophoneReady(): Promise<boolean> {
  const state = await panelMicrophoneState();
  if (state === 'granted' || state === 'unknown') return true;
  askForPanelMicrophone();
  return false;
}
