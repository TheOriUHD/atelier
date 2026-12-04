/**
 * Which of a person's browsers a session's Browser tool works in on a server (docs/design/extension-server-link.md).
 *
 * A browser is either relayed by a desktop app (Atelier for Chrome or Firefox connected to the app on its computer, which
 * lends `browser`) or the extension signed in to the server by itself, a device of its own. Whatever the session's folder
 * and wherever the person writes from, the person's own device's browser comes first, then the others, with no question
 * and no error while any is online:
 *
 * 1. the browser the model named (the person asked for one: "on my work laptop");
 * 2. the browser the session already works in (a task keeps its tabs in one browser);
 * 3. the browser on the device the person's latest message came from (the extension's own panel, or a desktop app's
 *    computer: the browser it relays, or one signed in directly that says it sits there);
 * 4. the browser used last anywhere, then any other online, longest connected first.
 *
 * A browser whose person turned off "other devices" serves only chats written on its own computer. A browser offered both directly
 * and through its desktop app is offered once, directly.
 */

export interface BrowserCandidate {
  /** The device lending it: the extension's own device, or the desktop app relaying it. */
  deviceId: string;
  /** The extension signed in by itself (its own device), not relayed by a desktop app. */
  direct: boolean;
  /** Direct only: the desktop app on the same computer, when the extension is connected to one. */
  hostDeviceId?: string;
  /** Direct only: whether sessions written from elsewhere may use it. */
  remote: boolean;
  /** The extension installs it is (a desktop app may say which it relays), to offer each browser once. */
  installIds: readonly string[];
}

export interface BrowserChoiceInput {
  /** Online devices lending `browser`, longest connected first. */
  candidates: readonly BrowserCandidate[];
  /** The device the model asked for by name, if any. */
  named?: string | undefined;
  /** The device the session last worked in. */
  inSession?: string | undefined;
  /** The device the person's latest message in this session came from. */
  ownDevice?: string | undefined;
  /** The device whose browser the person's sessions used last. */
  lastAnywhere?: string | undefined;
}

/** The browsers that may be offered, each once: a desktop's relay is dropped when every install it relays is linked directly. */
export function distinctBrowsers(candidates: readonly BrowserCandidate[]): BrowserCandidate[] {
  const direct = new Set(candidates.filter((c) => c.direct).flatMap((c) => c.installIds));
  return candidates.filter((c) => c.direct || !c.installIds.length || c.installIds.some((id) => !direct.has(id)));
}

/** Whether `c` is the browser on the device `own` (itself, or sitting on that desktop's computer, or relayed by it). */
export function onDevice(c: BrowserCandidate, own: string | undefined): boolean {
  return !!own && (c.deviceId === own || c.hostDeviceId === own);
}

/** The browsers this session may use: one kept from other devices only for chats written on its own computer. */
export function usableBrowsers(input: Pick<BrowserChoiceInput, 'candidates' | 'ownDevice'>): BrowserCandidate[] {
  return distinctBrowsers(input.candidates).filter((c) => c.remote || onDevice(c, input.ownDevice));
}

/** The device whose browser the session uses, or null when none of the person's browsers is online. */
export function browserDeviceFor(input: BrowserChoiceInput): string | null {
  const usable = usableBrowsers(input);
  // A desktop relaying a browser that is also linked directly stands for that direct link.
  const has = (id: string | undefined): BrowserCandidate | undefined => {
    if (!id) return undefined;
    const found = usable.find((c) => c.deviceId === id);
    if (found) return found;
    const relay = input.candidates.find((c) => c.deviceId === id && !c.direct);
    return relay ? usable.find((c) => c.direct && c.installIds.some((i) => relay.installIds.includes(i))) : undefined;
  };
  // The device itself (the panel's own browser, or the browser that desktop relays), else a browser sitting on it.
  const own = has(input.ownDevice) ?? (input.ownDevice ? usable.find((c) => c.direct && c.hostDeviceId === input.ownDevice) : undefined);
  return (has(input.named) ?? has(input.inSession) ?? own ?? has(input.lastAnywhere) ?? usable[0])?.deviceId ?? null;
}
