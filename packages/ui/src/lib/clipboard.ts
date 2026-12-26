/**
 * Every Copy button writes through here. Browsers offer the clipboard API only on https and localhost, so on a server
 * opened over plain http the text is copied the older way, from a selection.
 */
import { toast } from '../components/ui/index.ts';

/** Writes text to the clipboard; false when the browser or window refuses. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // An older webview or an insecure page: the selection-based way still works on a click.
    return copySelected(text);
  }
}

/** Writes text to the clipboard and says so when it couldn't. True once it is there. */
export async function copyText(text: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  if (!ok) toast.error('Couldn’t copy to the clipboard.');
  return ok;
}

function copySelected(text: string): boolean {
  const focused = document.activeElement;
  const area = document.createElement('textarea');
  try {
    area.value = text;
    area.readOnly = true;
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    // Inside an open dialog: one outside it is taken the focus from before it can be copied.
    (focused?.closest('[role="dialog"]') ?? document.body).append(area);
    area.focus({ preventScroll: true });
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
