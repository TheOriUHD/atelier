// Atelier's side panel (Chrome's side panel, Firefox's sidebar): the chat for the tab the person is looking at, next to
// it. It talks to the person's Atelier (the desktop app, or the server it is signed in to) through the worker and the
// native messaging host, on a backend connection of its own (`panel` messages, packages/protocol/src/browser.ts), with
// the same JSON-RPC calls and live session state as the app (packages/client). Each tab has its own chat; switching
// tabs switches chats, and a chat keeps working in its tab meanwhile. Sending shares the tab with the chat, so the
// Browser tool can read and act in it (worker.ts).
//
// Opened as a page with `?tab=<id>` (tests, or a browser without a side panel) it stays with that tab.

import { createLiveSessions, type LiveSessionState } from '@atelier/client';
import { createRpcClient, type AppContract, type Part, type RpcMessage, type Transport } from '@atelier/protocol';
import { panelNote } from '../../../packages/protocol/src/browser.ts';
import type { PanelToWorker, WorkerToPanel } from './panel-link.ts';
import { isBusy, markdown, panelAsk, panelItems, type PanelAsk, type PanelItem } from './panel-view.ts';

const ext: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
const PANEL_CHATS = 'panelChats';
const DOWNLOAD = 'https://atelierhq.dev/download';
/** With the app reachable but no answer to the panel's connection for this long, the app is too old for it. */
const OPEN_TIMEOUT_MS = 6_000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = $<HTMLDivElement>('log');
const empty = $<HTMLDivElement>('empty');
const status = $<HTMLDivElement>('status');
const ask = $<HTMLDivElement>('ask');
const form = $<HTMLFormElement>('composer');
const input = $<HTMLTextAreaElement>('message');
const sendButton = $<HTMLButtonElement>('send');
const newChat = $<HTMLButtonElement>('new-chat');
const tabTitle = $<HTMLSpanElement>('tab-title');
const tabIcon = $<HTMLImageElement>('tab-icon');

// ---------------------------------------------------------------- the connection

type LinkState = 'connecting' | 'open' | 'offline' | 'closed';
let linkState: LinkState = 'connecting';
let problem = '';
let openTimer: ReturnType<typeof setTimeout> | undefined;
const rpcHandlers = new Set<(message: RpcMessage) => void>();
const closeHandlers = new Set<() => void>();
const reconnectHandlers = new Set<() => void>();
/** Calls made before the connection opened, sent once it does. */
let waiting: RpcMessage[] = [];
let wasOpen = false;

const worker = ext.runtime.connect({ name: 'panel' });
const toWorker = (message: PanelToWorker) => worker.postMessage(message);

worker.onMessage.addListener((raw) => {
  const message = raw as WorkerToPanel;
  if ('rpc' in message) {
    for (const handler of rpcHandlers) handler(message.rpc as RpcMessage);
    return;
  }
  clearTimeout(openTimer);
  if (message.state === 'open') {
    setLink('open');
    const queued = waiting;
    waiting = [];
    for (const m of queued) toWorker({ rpc: m });
    if (wasOpen) for (const handler of reconnectHandlers) handler();
    wasOpen = true;
    return;
  }
  // Calls under way won't be answered on this connection.
  for (const handler of closeHandlers) handler();
  waiting = [];
  setLink(message.state, message.state === 'closed' ? (message.problem ?? '') : '');
});
// The worker went (an update or reload of the extension): nothing more can come through this page.
worker.onDisconnect.addListener(() => setLink('closed', 'Atelier for this browser was updated or restarted: close this panel and open it again.'));

openTimer = setTimeout(() => {
  if (linkState === 'connecting') setLink('closed', 'The Atelier app didn’t answer. The side panel needs the newest Atelier app: update it, then try again.');
}, OPEN_TIMEOUT_MS);

const transport: Transport = {
  send(message) {
    if (linkState === 'open') toWorker({ rpc: message });
    else if ('id' in message && 'method' in message) waiting.push(message);
  },
  onMessage(handler) {
    rpcHandlers.add(handler);
    return () => void rpcHandlers.delete(handler);
  },
  onClose(handler) {
    closeHandlers.add(handler);
    return () => void closeHandlers.delete(handler);
  },
};
// The contract's schemas aren't needed to call: the backend checks what it gets.
const rpc = createRpcClient({} as AppContract, transport);
const live = createLiveSessions({ rpc: () => rpc, onReconnect: (handler) => void reconnectHandlers.add(handler) });

function setLink(state: LinkState, why = ''): void {
  linkState = state;
  problem = why;
  render();
}

function retry(): void {
  setLink('connecting');
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    if (linkState === 'connecting') setLink('closed', 'The Atelier app didn’t answer. The side panel needs the newest Atelier app: update it, then try again.');
  }, OPEN_TIMEOUT_MS);
  toWorker({ retry: true });
}

// ---------------------------------------------------------------- the tab and its chat

interface CurrentTab {
  id: number;
  url: string;
  title: string;
  icon?: string;
}

const fixedTab = Number(new URLSearchParams(location.search).get('tab')) || null;
let windowId: number | undefined;
let tab: CurrentTab | null = null;
let chats: Record<string, string> = {};
let sessionId: string | null = null;
let unsubscribe: (() => void) | null = null;
let state: LiveSessionState | null = null;
let sending = false;
let error = '';

const describeTab = (t: chrome.tabs.Tab): CurrentTab => ({ id: t.id!, url: t.url ?? t.pendingUrl ?? '', title: t.title ?? '', ...(t.favIconUrl && /^(https?:|data:image\/)/.test(t.favIconUrl) ? { icon: t.favIconUrl } : {}) });

async function loadTab(): Promise<void> {
  const t = fixedTab ? await ext.tabs.get(fixedTab).catch(() => null) : (await ext.tabs.query({ active: true, currentWindow: true }))[0];
  tab = t?.id !== undefined ? describeTab(t) : null;
  follow();
}

/** Shows the chat of the tab in front (none yet: the empty panel, ready for a first message). */
function follow(): void {
  const next = tab ? (chats[String(tab.id)] ?? null) : null;
  if (next === sessionId) return render();
  unsubscribe?.();
  unsubscribe = null;
  if (sessionId) live.release(sessionId);
  sessionId = next;
  state = null;
  error = '';
  if (sessionId) {
    live.retain(sessionId);
    const store = live.store(sessionId);
    state = store.getState();
    unsubscribe = store.subscribe((s) => {
      state = s;
      render();
    });
  }
  render();
  input.focus();
}

ext.tabs.onActivated.addListener((info) => {
  if (fixedTab || (windowId !== undefined && info.windowId !== windowId)) return;
  void loadTab();
});
ext.tabs.onUpdated.addListener((id, change, t) => {
  if (id !== tab?.id || (change.title === undefined && change.url === undefined && change.status === undefined)) return;
  tab = describeTab(t);
  renderTab();
});
ext.tabs.onRemoved.addListener((id) => {
  if (id === tab?.id && fixedTab) setLink('closed', 'This tab was closed.');
});
ext.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session' || !changes[PANEL_CHATS]) return;
  chats = (changes[PANEL_CHATS].newValue as Record<string, string> | undefined) ?? {};
  follow();
});

// ---------------------------------------------------------------- sending

async function send(text: string): Promise<void> {
  const here = tab;
  if (!here || !text.trim() || sending) return;
  sending = true;
  error = '';
  render();
  try {
    let id = chats[String(here.id)];
    if (!id) {
      const created = await rpc.call('sessions.create', { mode: 'chat' });
      id = created.id;
      chats = { ...chats, [String(here.id)]: id };
      follow();
    }
    // The tab is the chat's to read and act in from now on (before the message, so its first step finds it shared).
    toWorker({ share: { tab: here.id, session: id } });
    const parts: Part[] = [
      { type: 'text', text },
      { type: 'context', text: panelNote({ tab: here.id, url: here.url, title: here.title }) },
    ];
    if (state && isBusy(state)) await rpc.call('chat.queue', { sessionId: id, parts });
    else await rpc.call('chat.send', { sessionId: id, parts });
    input.value = '';
    fit();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    sending = false;
    render();
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (state && isBusy(state) && !input.value.trim() && sessionId) {
    void rpc.call('chat.stop', { sessionId }).catch((e: unknown) => showError(e));
    return;
  }
  void send(input.value);
});
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});
input.addEventListener('input', () => {
  fit();
  renderComposer();
});
newChat.addEventListener('click', () => {
  if (!tab) return;
  chats = { ...chats };
  delete chats[String(tab.id)];
  toWorker({ share: { tab: tab.id, session: null } });
  follow();
});
for (const chip of document.querySelectorAll<HTMLButtonElement>('[data-prompt]')) chip.addEventListener('click', () => void send(chip.dataset.prompt!));

function fit(): void {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
}

function showError(e: unknown): void {
  error = e instanceof Error ? e.message : String(e);
  render();
}

// ---------------------------------------------------------------- drawing

function render(): void {
  renderTab();
  renderStatus();
  renderLog();
  renderAsk();
  renderComposer();
}

function renderTab(): void {
  tabTitle.textContent = tab ? tab.title || tab.url || 'This tab' : 'No tab';
  tabTitle.title = tab?.url ?? '';
  if (tab?.icon) {
    tabIcon.src = tab.icon;
    tabIcon.hidden = false;
  } else tabIcon.hidden = true;
  newChat.disabled = !sessionId;
}

function renderStatus(): void {
  status.replaceChildren();
  status.hidden = linkState === 'open' && !error && !(state?.status === 'error');
  if (status.hidden) return;
  const text = document.createElement('p');
  const actions: HTMLElement[] = [];
  if (linkState === 'connecting') text.textContent = 'Connecting to Atelier…';
  else if (linkState === 'offline') {
    text.textContent = 'Atelier isn’t running on this computer. Open the Atelier app, then try again.';
    actions.push(button('Try again', retry));
    const link = document.createElement('a');
    link.href = DOWNLOAD;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Get Atelier';
    actions.push(link);
  } else if (linkState === 'closed') {
    text.textContent = problem || 'The connection to Atelier ended.';
    actions.push(button('Try again', retry));
  } else text.textContent = state?.status === 'error' ? (state.error ?? 'This chat couldn’t be loaded.') : error;
  status.dataset.kind = linkState === 'connecting' ? 'info' : 'problem';
  status.append(text);
  if (actions.length) {
    const row = document.createElement('div');
    row.className = 'actions';
    row.append(...actions);
    status.append(row);
  }
}

/** Each item's element and what it was drawn from, so only what changed is drawn again. */
const drawn = new Map<string, { node: HTMLElement; signature: string }>();

function renderLog(): void {
  const items = state ? panelItems(state) : [];
  empty.hidden = items.length > 0 || !!sessionId;
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const keep = new Set<string>();
  let before: ChildNode | null = log.firstChild;
  for (const item of items) {
    keep.add(item.key);
    const signature = JSON.stringify(item);
    let entry = drawn.get(item.key);
    if (!entry || entry.signature !== signature) {
      const node = draw(item, entry?.node);
      if (entry && entry.node !== node) entry.node.replaceWith(node);
      entry = { node, signature };
      drawn.set(item.key, entry);
    }
    if (entry.node !== before) log.insertBefore(entry.node, before);
    before = entry.node.nextSibling;
  }
  for (const [key, entry] of drawn) {
    if (keep.has(key)) continue;
    entry.node.remove();
    drawn.delete(key);
  }
  // The thinking dots while a run waits for its first words.
  const working = !!state && isBusy(state) && !state.pending && !items.some((i) => (i.kind === 'text' && i.streaming) || (i.kind === 'activity' && i.running));
  let dots = log.querySelector<HTMLElement>('.working');
  if (working && !dots) {
    dots = document.createElement('div');
    dots.className = 'working';
    dots.setAttribute('role', 'status');
    dots.setAttribute('aria-label', 'Working');
    dots.innerHTML = '<span></span><span></span><span></span>';
  }
  if (working) log.append(dots!);
  else dots?.remove();
  if (nearBottom) log.scrollTop = log.scrollHeight;
}

function draw(item: PanelItem, old?: HTMLElement): HTMLElement {
  if (item.kind === 'activity') {
    // A run of steps keeps whether the person opened it.
    const details = old instanceof HTMLDetailsElement ? old : document.createElement('details');
    details.className = `activity${item.running ? ' running' : ''}`;
    const summary = document.createElement('summary');
    summary.textContent = item.running ? (item.steps.at(-1)?.text ?? item.label) : item.label;
    const list = document.createElement('ol');
    for (const step of item.steps) {
      const li = document.createElement('li');
      li.textContent = step.text;
      if (step.failed) li.className = 'failed';
      else if (step.running) li.className = 'running';
      list.append(li);
    }
    details.replaceChildren(summary, list);
    return details;
  }
  const node = document.createElement('div');
  node.className = `item ${item.kind}`;
  if (item.kind === 'user') node.textContent = item.text;
  else if (item.kind === 'text') {
    node.innerHTML = markdown(item.text);
    if (item.streaming) node.classList.add('streaming');
  } else node.textContent = item.text;
  return node;
}

let askedFor = '';
function renderAsk(): void {
  const asked = state && linkState === 'open' ? panelAsk(state.pending) : null;
  ask.hidden = !asked;
  if (!asked) {
    askedFor = '';
    ask.replaceChildren();
    return;
  }
  // Drawn once per question, so what the person picked stays while the chat streams.
  if (askedFor === asked.id) return;
  askedFor = asked.id;
  ask.replaceChildren(...drawAsk(asked));
}

function drawAsk(asked: PanelAsk): HTMLElement[] {
  const respond = (answer: unknown) => {
    if (!sessionId) return;
    void rpc.call('chat.respond', { sessionId, interactionId: asked.id, answer: answer as never }).catch((e: unknown) => showError(e));
  };
  if (asked.kind === 'permission') {
    const title = document.createElement('p');
    title.className = 'ask-title';
    title.textContent = asked.title;
    const detail = document.createElement('p');
    detail.className = 'ask-detail';
    detail.textContent = asked.detail;
    const row = document.createElement('div');
    row.className = 'actions';
    row.append(button('Allow', () => respond({ behavior: 'allow' }), 'primary'), button('Deny', () => respond({ behavior: 'deny' })));
    return [title, ...(asked.detail ? [detail] : []), row];
  }
  if (asked.kind === 'elicitation') {
    const text = document.createElement('p');
    text.textContent = `${asked.text} Answer it in the Atelier app.`;
    const row = document.createElement('div');
    row.className = 'actions';
    row.append(button('Decline', () => respond({ action: 'decline' })));
    return [text, row];
  }
  const chosen = new Map<string, Set<string>>();
  const typed = new Map<string, string>();
  const nodes: HTMLElement[] = [];
  for (const q of asked.questions) {
    const box = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = q.question;
    box.append(legend);
    const picks = new Set<string>();
    chosen.set(q.question, picks);
    const options = document.createElement('div');
    options.className = 'options';
    for (const option of q.options) {
      const b = button(option.label, () => {
        if (!q.multiSelect) {
          picks.clear();
          for (const other of options.children) other.setAttribute('aria-pressed', 'false');
        }
        if (picks.has(option.label)) picks.delete(option.label);
        else picks.add(option.label);
        b.setAttribute('aria-pressed', String(picks.has(option.label)));
      });
      b.setAttribute('aria-pressed', 'false');
      if (option.description) b.title = option.description;
      options.append(b);
    }
    const own = document.createElement('input');
    own.type = 'text';
    own.placeholder = 'Or type your own answer';
    own.setAttribute('aria-label', `Your own answer: ${q.question}`);
    own.addEventListener('input', () => typed.set(q.question, own.value));
    box.append(options, own);
    nodes.push(box);
  }
  const row = document.createElement('div');
  row.className = 'actions';
  row.append(
    button(
      'Answer',
      () => {
        const answers: Record<string, string> = {};
        for (const q of asked.questions) {
          const text = typed.get(q.question)?.trim() || [...(chosen.get(q.question) ?? [])].join(', ');
          if (text) answers[q.question] = text;
        }
        respond({ answers });
      },
      'primary',
    ),
    button('Skip', () => respond({ answers: {} })),
  );
  return [...nodes, row];
}

function renderComposer(): void {
  const busy = !!state && isBusy(state);
  const ready = linkState === 'open' && !!tab && !sending;
  input.disabled = linkState !== 'open' || !tab;
  input.placeholder = !tab ? 'No tab to talk about' : busy ? 'Add to what Atelier is doing…' : sessionId ? 'Reply…' : 'Ask about this page, or what to do on it…';
  const stop = busy && !input.value.trim();
  sendButton.dataset.mode = stop ? 'stop' : 'send';
  sendButton.setAttribute('aria-label', stop ? 'Stop' : 'Send');
  sendButton.title = stop ? 'Stop' : 'Send';
  sendButton.disabled = !ready || (!stop && !input.value.trim());
}

function button(label: string, onClick: () => void, kind = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (kind) b.className = kind;
  b.addEventListener('click', onClick);
  return b;
}

// ---------------------------------------------------------------- start

void (async () => {
  chats = ((await ext.storage.session.get(PANEL_CHATS))[PANEL_CHATS] as Record<string, string> | undefined) ?? {};
  windowId = (await ext.windows.getCurrent().catch(() => undefined))?.id;
  await loadTab();
})();
render();
