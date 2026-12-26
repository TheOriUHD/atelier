/**
 * Unsent messages, kept per message box in this browser or window so leaving a conversation (or reloading) doesn't lose
 * what was typed. Each box names its draft (`draftKey`); drafts are kept apart per server and signed-in person, so
 * another account on this device doesn't see them. Uploaded attachment references are kept alongside the text.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FileRef } from '@atelier/protocol';
import { keys } from './queries.ts';
import { desktop } from './platform.ts';
import { rpc } from './rpc.ts';

const KEY = 'atelier.drafts';

/** Drafts left alone this long are dropped (their conversations were likely deleted or forgotten). */
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** At most this many drafts are kept, the most recently typed in. */
export const MAX_DRAFTS = 50;

/** The draft names: each conversation its own, the new chat and the new Cowork task one together, Code's new session its own. */
export const draftKeys = {
  session: (id: string) => `session:${id}`,
  newChat: 'new',
  newCode: 'new:code',
  project: (id: string) => `project:${id}`,
  /** A side chat's: kept while this window is open only, as its conversation may be a temporary one. */
  side: (id: string) => `side:${id}`,
};

export interface DraftAttachment {
  key: string;
  name: string;
  mime: string;
  size: number;
  file: FileRef;
  lines?: number;
}

interface Draft {
  text: string;
  attachments?: DraftAttachment[];
  /** Passages it replies to; on this device only. */
  quotes?: string[];
  at: number;
  /** The backend has it like this too (lib/draft-sync.ts). */
  kept?: boolean;
}
type Drafts = Record<string, Draft>;

/** Drafts that never reach the storage, nor the backend. */
let unstored: Drafts = {};
const isUnstored = (key: string) => key.includes('|side:');

let lastRaw: string | null = null;
let lastDrafts: Drafts = {};
const listeners = new Set<() => void>();

function read(storage = safeStorage()): Drafts {
  let raw: string | null;
  try {
    raw = storage?.getItem(KEY) ?? null;
  } catch {
    return lastDrafts;
  }
  if (raw === lastRaw) return lastDrafts;
  lastRaw = raw;
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    lastDrafts = parsed && typeof parsed === 'object' ? (parsed as Drafts) : {};
  } catch {
    lastDrafts = {};
  }
  return lastDrafts;
}

/** `drafts` without the ones older than `DRAFT_MAX_AGE_MS`, and only the `MAX_DRAFTS` most recent. */
export function pruneDrafts(drafts: Drafts, now: number): Drafts {
  const kept = Object.entries(drafts)
    .filter(([, d]) => typeof d?.text === 'string' && (d.text !== '' || !!d.attachments?.length || !!d.quotes?.length) && typeof d.at === 'number' && now - d.at < DRAFT_MAX_AGE_MS)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_DRAFTS);
  return Object.fromEntries(kept);
}

const draftOf = (key: string): Draft | undefined => (isUnstored(key) ? unstored : read())[key];

export function draftText(key: string): string {
  return draftOf(key)?.text ?? '';
}

export const draftQuotes = (key: string): string[] => draftOf(key)?.quotes ?? [];

const NO_ATTACHMENTS: DraftAttachment[] = [];
export function draftAttachments(key: string): DraftAttachment[] {
  const draft = draftOf(key);
  return draft && Date.now() - draft.at < DRAFT_MAX_AGE_MS ? (draft.attachments ?? NO_ATTACHMENTS) : NO_ATTACHMENTS;
}

/** Updates just the text; attachment-only drafts remain until their files are removed. */
export function saveDraft(key: string, text: string, now = Date.now()): void {
  updateDraft(key, { text }, now);
}

export function saveDraftAttachments(key: string, attachments: DraftAttachment[], now = Date.now()): void {
  // Deliberately whitelist metadata: never keep previews, local Files, or base64 in browser storage.
  updateDraft(key, { attachments: attachments.map(({ key, name, mime, size, file, lines }) => ({ key, name, mime, size, file, ...(lines === undefined ? {} : { lines }) })) }, now);
}

export function saveDraftQuotes(key: string, quotes: string[], now = Date.now()): void {
  if (quotes.length || draftQuotes(key).length) updateDraft(key, { quotes }, now);
}

/** Puts `text` back into a message box that isn't on the page, on a line of its own: after what is there, or `before` it. */
export function addToDraft(key: string, text: string, before = false): void {
  const there = draftText(key);
  saveDraft(key, before ? withLine(text, there) : withLine(there, text));
}

/** `more` after what a message box holds, on a line of its own. */
export const withLine = (text: string, more: string): string => (!text.trim() ? more : !more.trim() ? text : `${text.replace(/\s+$/, '')}\n${more}`);

function updateDraft(key: string, patch: Partial<Draft>, now: number): void {
  if (isUnstored(key)) {
    unstored = pruneDrafts({ ...unstored, [key]: { text: '', ...unstored[key], ...patch, at: now } }, now);
    for (const listener of listeners) listener();
    return;
  }
  const storage = safeStorage();
  const next = { ...read(storage) };
  next[key] = { text: '', ...next[key], ...patch, at: now, kept: false };
  store(next, now, storage);
  for (const listener of changes) listener(key);
}

function store(next: Drafts, now: number, storage = safeStorage()): void {
  lastDrafts = pruneDrafts(next, now);
  try {
    lastRaw = JSON.stringify(lastDrafts);
    storage?.setItem(KEY, lastRaw);
  } catch {
    // Storage blocked or full: the draft still lasts while this page is open.
  }
  for (const listener of listeners) listener();
}

const changes = new Set<(stored: string) => void>();
/** Tells what was typed or attached here (not what came from another device). */
export function onDraftChange(listener: (stored: string) => void): () => void {
  changes.add(listener);
  return () => changes.delete(listener);
}

/** One person's drafts by message box; `kept` is false for what the backend doesn't have yet, absent from before it kept any. */
export function draftsOf(scope: string): Map<string, { text: string; attachments: DraftAttachment[]; at: number; kept?: boolean }> {
  const mine = Object.entries(pruneDrafts(read(), Date.now())).filter(([key]) => key.startsWith(`${scope}|`));
  return new Map(mine.map(([key, d]) => [key.slice(scope.length + 1), { text: d.text, attachments: d.attachments ?? NO_ATTACHMENTS, at: d.at, kept: d.kept }]));
}

/** Another window of this browser or app changed the draft in the storage they share: this one shows it as it is there. */
export function refreshDraft(stored: string): void {
  for (const listener of listeners) listener();
  for (const listener of applied) listener(stored);
}

/** Follows what the windows beside this one write into the storage. */
export function followStorage(): () => void {
  const files = (raw: string | null): Record<string, string> => {
    try {
      return Object.fromEntries(Object.entries(JSON.parse(raw ?? '{}') as Drafts).map(([key, d]) => [key, JSON.stringify(d.attachments ?? [])]));
    } catch {
      return {};
    }
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    for (const listener of listeners) listener();
    const [was, is] = [files(e.oldValue), files(e.newValue)];
    for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) if ((was[key] ?? '[]') !== (is[key] ?? '[]')) for (const listener of applied) listener(key);
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

const applied = new Set<(stored: string) => void>();
/** Tells what came from another device: attachments shown in an open message box follow. */
export function onDraftApplied(listener: (stored: string) => void): () => void {
  applied.add(listener);
  return () => applied.delete(listener);
}

export function applyDraft(scope: string, draft: { key: string; text: string; attachments: DraftAttachment[]; at: number }): void {
  const stored = `${scope}|${draft.key}`;
  const { quotes } = read()[stored] ?? {};
  store({ ...read(), [stored]: { ...(quotes ? { quotes } : {}), text: draft.text, attachments: draft.attachments, at: Date.now(), kept: true } }, Date.now());
  for (const listener of applied) listener(stored);
}

/** The backend has it, unless it was changed again meanwhile. */
export function markDraftKept(scope: string, key: string, at: number): void {
  const stored = `${scope}|${key}`;
  const draft = read()[stored];
  if (draft?.at === at) store({ ...read(), [stored]: { ...draft, kept: true } }, Date.now());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whose drafts these are: the server (desktop app: this computer or the server it connects to) and the signed-in person. */
export function useDraftScope(enabled: boolean): string | null {
  const { data: account } = useQuery({ queryKey: keys.account, queryFn: () => rpc().call('account.get', {}), enabled });
  const { data: connection } = useQuery({ queryKey: ['connection'], queryFn: () => desktop!.connection.get(), enabled: enabled && !!desktop });
  if (!account) return null;
  if (!desktop) return account.id;
  if (!connection) return null;
  return `${connection.mode === 'server' ? (connection.serverUrl ?? '') : 'local'} ${account.id}`;
}

/**
 * The draft named `key`, kept as it changes; without a key it is only the box's own state. The third says what is kept
 * right now, also once the box is gone (null: nothing is).
 */
export function useDraft(key: string | undefined): readonly [string, (text: string) => void, () => string | null] {
  const scope = useDraftScope(!!key);
  const stored = key && scope ? `${scope}|${key}` : null;
  const [local, setLocal] = useState('');
  const unkept = useRef('');
  const kept = useSyncExternalStore(subscribe, () => (stored ? draftText(stored) : ''));
  // Typed before the account was known: kept once it is, unless a draft was already there.
  useEffect(() => {
    if (!stored || !unkept.current) return;
    if (!draftText(stored)) saveDraft(stored, unkept.current);
    unkept.current = '';
  }, [stored]);
  // A new chat made temporary, or an ordinary one again: what was typed goes along. A temporary one leaves no draft behind.
  const before = useRef(key);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = key;
    if (was === key || (was && key)) return;
    if (!key) {
      const left = scope ? `${scope}|${was}` : null;
      const typed = left ? draftText(left) : '';
      unkept.current = '';
      if (!typed) return;
      saveDraft(left!, '');
      setLocal(typed);
    } else if (local) {
      if (stored) {
        addToDraft(stored, local);
        setLocal('');
      } else unkept.current = local;
    }
  }, [key, scope, stored, local]);
  const set = useCallback(
    (text: string) => {
      if (stored) return saveDraft(stored, text);
      if (key) unkept.current = text;
      setLocal(text);
    },
    [stored, key],
  );
  const now = useCallback(() => (stored ? draftText(stored) : null), [stored]);
  return [stored ? kept : local, set, now];
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
