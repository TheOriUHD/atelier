/** What follows a person from device to device: unsent messages, how far they read, saved prompts; and their phones. */
import { z } from 'zod';
import { FileRef } from './domain.ts';

/** An unsent message, by the box it is in: `session:<id>`, `new`, `new:code` or `project:<id>`. Empty: nothing is left of it. */
export const Draft = z.object({
  key: z.string().min(1).max(200),
  text: z.string().max(200_000),
  attachments: z.array(z.object({ key: z.string().max(100), name: z.string().max(500), mime: z.string().max(200), size: z.number(), file: FileRef, lines: z.number().int().optional() })).max(50),
  /** When it was last changed, by the backend's clock: the latest change is the one that counts. */
  at: z.number(),
});
export type Draft = z.infer<typeof Draft>;

/** At most this many drafts are kept per person, the most recently typed in, for this long. */
export const MAX_KEPT_DRAFTS = 50;
export const DRAFT_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/** A message someone sends often, picked with "/" in the message box: it goes into the box, to be changed or sent. */
export const SavedPrompt = z.object({ id: z.string(), name: z.string(), text: z.string(), createdAt: z.number() });
export type SavedPrompt = z.infer<typeof SavedPrompt>;
export const SavedPromptDraft = z.object({ name: z.string().trim().min(1).max(80), text: z.string().trim().min(1).max(50_000) });
export type SavedPromptDraft = z.infer<typeof SavedPromptDraft>;
export const MAX_SAVED_PROMPTS = 200;

/**
 * A phone that is told things while its app is closed. Apple's push service carries the messages through Atelier's relay,
 * so they are sealed with `key` (AES-256-GCM, base64), which only the phone and this backend have.
 */
export const PhoneRegistration = z.object({
  token: z.string().regex(/^[0-9a-f]{32,400}$/i),
  key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  /** The app came from Xcode, not from the App Store: Apple has another service for those. */
  sandbox: z.boolean(),
});
export type PhoneRegistration = z.infer<typeof PhoneRegistration>;

/**
 * A running task as a phone's lock screen shows it. Apple carries it unsealed, so it says nothing of the chat: how it
 * stands, how much of its list is done, and one of a few words for what it does. What it is really about goes beside it,
 * sealed (`LiveProgressWords`).
 */
export const LiveProgressState = z.object({
  phase: z.enum(['working', 'waiting', 'done', 'failed']),
  done: z.number().int().min(0).max(9_999),
  total: z.number().int().min(0).max(9_999),
  doing: z.enum(['think', 'write', 'run', 'read', 'edit', 'search', 'web', 'agent', 'draw', 'work']).nullable(),
});
export type LiveProgressState = z.infer<typeof LiveProgressState>;

/** The words that belong to it, which only the phone can open. */
export interface LiveProgressWords {
  /** What it does right now, or what it asks while it waits. */
  step: string | null;
  /** The item of its task list it is at. */
  task: string | null;
}

/** What a sealed message holds once the phone opened it. */
export interface PhoneNotice {
  title: string;
  /** What it wants of the person, under the chat's name. */
  subtitle?: string;
  body: string;
  sessionId: string | null;
  mode: 'chat' | 'work' | 'code' | null;
  /** A permission that can be answered from the notification. */
  permission?: string;
  /** The reminder it is, which the phone may have rung for already. */
  reminder?: string;
}
