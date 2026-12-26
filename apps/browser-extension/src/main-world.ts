// Functions run in the page's own world, next to its scripts (chrome.scripting.executeScript with world MAIN), for what
// can't be done from outside it. Each is sent as its source text, so it must be self-contained: no imports, no closures
// over this module, only its arguments.

interface Acting {
  until: number;
  accept: boolean;
  said: string[];
  /** What a click is waited for: a file picker, or a file the page hands out itself; `let`: the person wants that file saved. */
  catching: 'picker' | 'download' | 'let' | null;
  field: HTMLInputElement | null;
  pick: ((files: File[]) => void) | null;
  /** A file the page meant for the Downloads folder: its address (or its content), and the name it gave it. */
  given: { url?: string; blob?: Blob; name: string } | null;
}

interface Shared {
  __atelierKept?: boolean;
  /** Until when what the page asks the person (alert, confirm, a file picker) is answered here, as Atelier is acting. */
  __atelierActing?: Acting;
}

/**
 * Runs in Atelier's own tabs: a link that would open a tab or a window opens in this one instead, and so does window.open.
 * A new tab would come to the front of the person's window and its app over theirs.
 */
export function keepInThisTab(): void {
  const flag = window as unknown as Shared;
  if (flag.__atelierKept) return;
  flag.__atelierKept = true;
  document.addEventListener(
    'click',
    (event) => {
      const link = (event.target as Element | null)?.closest?.('a[target], area[target]') as HTMLAnchorElement | null;
      if (link && link.target && link.target !== '_self') link.target = '_self';
    },
    true,
  );
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target as HTMLFormElement | null;
      if (form && form.target && form.target !== '_self') form.target = '_self';
    },
    true,
  );
  window.open = ((url?: string | URL) => {
    if (url) location.href = String(url);
    return window;
  }) as typeof window.open;
}

/**
 * For the next few seconds Atelier is at work here: a page's alert, confirm or prompt would hold up the whole tab with
 * nobody there to answer, and a "leave this page?" too. They are answered (Cancel, unless `accept`) and noted. With
 * `catching`, a button that would open the file picker gives its field instead, or one that would save a file gives that. After that everything is as it was, for
 * the person who uses the tab.
 */
export function actHere(ms: number, accept: boolean, catching: Acting['catching']): void {
  const w = window as unknown as Shared;
  const known = w.__atelierActing;
  if (known) return void Object.assign(known, { until: Date.now() + ms, accept, catching, field: catching ? null : known.field, pick: catching ? null : known.pick, given: catching ? null : known.given, said: [] });
  const acting: Acting = (w.__atelierActing = { until: Date.now() + ms, accept, said: [], catching, field: null, pick: null, given: null });
  const on = () => Date.now() < acting.until;
  const { alert, confirm, prompt } = window;
  const short = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  window.alert = (message?: unknown) => (on() ? void acting.said.push(`The page said: "${short(message)}"`) : alert.call(window, message));
  window.confirm = (message?: string) => {
    if (!on()) return confirm.call(window, message);
    acting.said.push(`The page asked: "${short(message)}" It was answered with ${acting.accept ? 'OK' : 'Cancel: if it should happen, do it again with accept'}.`);
    return acting.accept;
  };
  window.prompt = (message?: string, preset?: string) => {
    if (!on()) return prompt.call(window, message, preset);
    acting.said.push(`The page asked for a text: "${short(message)}" It was cancelled: ask the person to answer it in the tab.`);
    return null;
  };
  window.addEventListener('beforeunload', (e) => on() && e.stopImmediatePropagation(), true);
  // The file picker: a click on a file field, in the page or made by a script and never put there.
  const isPicker = (el: unknown): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === 'file';
  const caught = (el: HTMLInputElement) => {
    if (!on() || acting.catching !== 'picker') return false;
    acting.field = el;
    return true;
  };
  window.addEventListener('click', (e) => isPicker(e.composedPath()[0]) && caught(e.composedPath()[0] as HTMLInputElement) && e.preventDefault(), true);
  const { click } = HTMLElement.prototype;
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    if (isPicker(this) && caught(this)) return;
    click.call(this);
  };
  const { showPicker } = HTMLInputElement.prototype;
  HTMLInputElement.prototype.showPicker = function (this: HTMLInputElement) {
    if (isPicker(this) && caught(this)) return;
    showPicker.call(this);
  };
  type Open = (options?: object) => Promise<unknown[]>;
  const files = window as unknown as { showOpenFilePicker?: Open };
  const open = files.showOpenFilePicker;
  if (open)
    files.showOpenFilePicker = (options) =>
      on() && acting.catching === 'picker'
        ? new Promise((resolve) => (acting.pick = (chosen) => resolve(chosen.map((f) => ({ kind: 'file', name: f.name, getFile: async () => f, queryPermission: async () => 'granted', requestPermission: async () => 'granted' })))))
        : open.call(window, options);
  // A file the page made or names itself: a link with `download`, in the page or never put there, or one to a blob.
  const hands = (a: HTMLAnchorElement) => {
    if (!on() || acting.catching === 'let' || !a.href || !(a.hasAttribute('download') || (acting.catching === 'download' && /^(blob|data):/.test(a.href)))) return false;
    if (acting.catching !== 'download') {
      // A plain click: nothing lands in the person's Downloads unasked, and whoever clicked learns how to get it.
      acting.said.push(`This saves a file${a.download ? `, "${short(a.download)}"` : ''}. It was held back: use download with the same ref to get it into the chat (or, if the person wants it on their computer, with to: "downloads").`);
      return true;
    }
    acting.given = { url: a.href, name: a.download };
    // A page often lets go of its blob right after the click.
    if (a.href.startsWith('blob:')) void fetch(a.href).then((r) => r.blob()).then((blob) => (acting.given = { blob, name: a.download }), () => undefined);
    return true;
  };
  window.addEventListener(
    'click',
    (e) => {
      const link = (e.composedPath().find((el) => el instanceof HTMLAnchorElement) as HTMLAnchorElement | undefined) ?? null;
      if (link && !e.defaultPrevented && hands(link)) e.preventDefault();
    },
    false,
  );
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (hands(this)) return;
    click.call(this);
  };
  const { dispatchEvent } = EventTarget.prototype;
  HTMLAnchorElement.prototype.dispatchEvent = function (this: HTMLAnchorElement, event: Event) {
    if (event.type === 'click' && !this.isConnected && hands(this)) return true;
    return dispatchEvent.call(this, event);
  };
  type Save = (options?: { suggestedName?: string }) => Promise<unknown>;
  const saving = window as unknown as { showSaveFilePicker?: Save };
  const save = saving.showSaveFilePicker;
  if (save)
    saving.showSaveFilePicker = async (options) => {
      if (!on() || acting.catching !== 'download') return save.call(window, options);
      const pieces: BlobPart[] = [];
      const name = options?.suggestedName ?? 'file';
      return {
        kind: 'file',
        name,
        createWritable: async () => ({
          write: async (piece: BlobPart | { type: string; data?: BlobPart }) => void pieces.push(piece && typeof piece === 'object' && 'type' in piece && 'data' in piece ? (piece.data as BlobPart) : (piece as BlobPart)),
          close: async () => void (acting.given = { blob: new Blob(pieces), name }),
        }),
      };
    };
}

/** The file the page handed out since `actHere`: where it is, or its content (base64) when only the page can reach it. */
export async function handedOut(max: number): Promise<{ url: string; name: string } | { data: string; mime: string; name: string } | { tooLarge: number; name: string } | null> {
  const acting = (window as unknown as { __atelierActing?: Acting }).__atelierActing;
  const given = acting?.given;
  if (!acting || !given) return null;
  if (!given.blob && given.url && !given.url.startsWith('blob:')) {
    acting.given = null;
    return { url: given.url, name: given.name };
  }
  // The blob is still being read.
  if (!given.blob) return null;
  acting.given = null;
  if (given.blob.size > max) return { tooLarge: given.blob.size, name: given.name };
  const bytes = new Uint8Array(await given.blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return { data: btoa(text), mime: given.blob.type, name: given.name };
}

/** Fetches from the page itself, as it would: its own address says where the request comes from. */
export async function fetchHere(url: string, max: number): Promise<{ data: string; mime: string; disposition: string | null; url: string } | { problem: string }> {
  try {
    const answer = await fetch(url, { credentials: 'include' });
    if (!answer.ok) return { problem: `the site answered ${answer.status}` };
    const blob = await answer.blob();
    if (blob.size > max) return { problem: `it is ${Math.round(blob.size / 1_000_000)} MB` };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768));
    return { data: btoa(text), mime: answer.headers.get('content-type') ?? blob.type, disposition: answer.headers.get('content-disposition'), url: answer.url };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

/** Has the browser save an address as a file, as a click on a link with `download` does. */
export function saveHere(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = '';
  document.body.append(link);
  link.click();
  link.remove();
}

/** What the page said or asked since `actHere`, and whether a file picker was caught. */
export function whatHappened(): { said: string[]; picker: boolean } {
  const acting = (window as unknown as Shared).__atelierActing;
  const said = acting?.said.splice(0) ?? [];
  return { said, picker: !!(acting?.field || acting?.pick) };
}

/**
 * Gives the page files: to the field marked with `token`, to the picker `actHere` caught, or dropped at a point. The
 * events are those of a person choosing or dropping them. `problem` says why the page wouldn't take them.
 */
export function giveFiles(
  to: { token?: string; drop?: { x: number; y: number } },
  given: { name: string; mime: string; data: string }[],
): { how: 'chosen' | 'dropped'; note?: string } | { problem: string } {
  const files = given.map((f) => {
    const text = atob(f.data);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return new File([bytes], f.name, { type: f.mime, lastModified: Date.now() });
  });
  const data = new DataTransfer();
  for (const f of files) data.items.add(f);

  if (to.drop) {
    const deepest = () => {
      let at = document.elementFromPoint(to.drop!.x, to.drop!.y);
      while (at?.shadowRoot?.elementFromPoint(to.drop!.x, to.drop!.y) && at.shadowRoot.elementFromPoint(to.drop!.x, to.drop!.y) !== at) at = at.shadowRoot.elementFromPoint(to.drop!.x, to.drop!.y);
      return at;
    };
    const on = deepest();
    if (!on) return { problem: 'there is nothing at that point' };
    const event = (type: string, el: Element) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: to.drop!.x, clientY: to.drop!.y, dataTransfer: data }));
    event('dragenter', on);
    // Many pages only draw the area to drop on once files hang over them.
    const area = deepest() ?? on;
    if (area !== on) event('dragenter', area);
    const taken = !event('dragover', area);
    if (!taken) {
      event('dragleave', area);
      return { problem: 'nothing there takes dropped files' };
    }
    event('drop', area);
    return { how: 'dropped' };
  }

  const acting = (window as unknown as Shared).__atelierActing;
  let field: HTMLInputElement | null = null;
  if (to.token) {
    const find = (root: Document | ShadowRoot): HTMLInputElement | null => {
      const here = root.querySelector(`[data-atelier-upload="${to.token}"]`);
      if (here) return here as HTMLInputElement;
      for (const el of root.querySelectorAll('*')) {
        const inner = el.shadowRoot && find(el.shadowRoot);
        if (inner) return inner;
      }
      return null;
    };
    field = find(document);
    field?.removeAttribute('data-atelier-upload');
  } else if (acting?.pick) {
    acting.pick(files);
    acting.pick = null;
    return { how: 'chosen' };
  } else if (acting) {
    field = acting.field;
    acting.field = null;
  }
  if (!field) return { problem: 'the file field is gone' };
  if (files.length > 1 && !field.multiple && !field.webkitdirectory) return { problem: `it takes one file, not ${files.length}` };
  // The page may only look at the type the field names; said, but still tried, as with a person who picks "All files".
  const takes = field.accept.split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
  const fits = (f: File) => !takes.length || takes.some((a) => (a.startsWith('.') ? f.name.toLowerCase().endsWith(a) : a.endsWith('/*') ? f.type.startsWith(a.slice(0, -1)) : f.type === a));
  const odd = files.filter((f) => !fits(f)).map((f) => f.name);
  field.files = data.files;
  field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  return { how: 'chosen', ...(odd.length ? { note: `The field asks for ${field.accept}, which ${odd.join(', ')} isn't: check whether the page took it.` } : {}) };
}
