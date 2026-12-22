/**
 * A window opened for one session ("Open in › New window"): the session's page and nothing around it, no sidebar. It
 * is decided when the window loads, from its address, so what the session navigates to doesn't bring the sidebar back.
 */
export const SOLO_PARAM = 'solo=1';

export function isSoloHash(hash: string): boolean {
  return /[?&]solo=1(?:&|$)/.test(hash);
}

export const solo = typeof window !== 'undefined' && isSoloHash(window.location.hash);

/** The small window of the quick question (apps/desktop/src/quick-box.ts), also once it shows the chat. */
export const quickWindow = solo && window.location.hash.startsWith('#/quick');
/** On X11 that window is cut to the bar; elsewhere it is see-through, with room for a shadow around it. */
export const quickFlat = quickWindow && window.location.hash.includes('flat=1');
if (quickWindow) document.documentElement.dataset.quick = quickFlat ? 'flat' : 'floating';

/** A task's live view popped out: it shows one picture, and leaves notifications to the app's other windows. */
export const liveWindow = solo && window.location.hash.startsWith('#/live/');
