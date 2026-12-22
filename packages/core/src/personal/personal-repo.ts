/** Each person's drafts, reading marks and saved prompts, kept so they are the same on all their devices. */
import { and, desc, eq, lt } from 'drizzle-orm';
import { DRAFT_KEPT_MS, MAX_KEPT_DRAFTS, MAX_SAVED_PROMPTS, type Draft, type SavedPrompt, type SavedPromptDraft } from '@atelier/protocol';
import type { Db } from '../store/db.ts';
import { drafts, readingMarks, savedPrompts } from '../store/schema.ts';
import { newId } from '../util/ids.ts';

/** Where someone stopped reading matters for so long; after that a conversation opens at its end again. */
const MARK_KEPT_MS = 180 * 24 * 60 * 60 * 1000;

export class PersonalRepo {
  constructor(private readonly db: Db) {}

  async drafts(userId: string): Promise<Draft[]> {
    await this.db.delete(drafts).where(and(eq(drafts.userId, userId), lt(drafts.at, Date.now() - DRAFT_KEPT_MS)));
    const rows = await this.db.select().from(drafts).where(eq(drafts.userId, userId)).orderBy(desc(drafts.at)).all();
    for (const old of rows.slice(MAX_KEPT_DRAFTS)) await this.dropDraft(userId, old.key);
    return rows.slice(0, MAX_KEPT_DRAFTS).map(({ userId: _user, ...draft }) => draft);
  }

  async saveDraft(userId: string, draft: Omit<Draft, 'at'>): Promise<Draft> {
    const saved = { ...draft, at: Date.now() };
    if (!draft.text && !draft.attachments.length) await this.dropDraft(userId, draft.key);
    else await this.db.insert(drafts).values({ userId, ...saved }).onConflictDoUpdate({ target: [drafts.userId, drafts.key], set: { text: saved.text, attachments: saved.attachments, at: saved.at } });
    return saved;
  }

  private async dropDraft(userId: string, key: string): Promise<void> {
    await this.db.delete(drafts).where(and(eq(drafts.userId, userId), eq(drafts.key, key)));
  }

  async readTo(userId: string, sessionId: string): Promise<string | null> {
    const row = await this.db.select().from(readingMarks).where(and(eq(readingMarks.userId, userId), eq(readingMarks.sessionId, sessionId))).get();
    return row?.messageId ?? null;
  }

  async markRead(userId: string, sessionId: string, messageId: string): Promise<void> {
    const at = Date.now();
    await this.db.insert(readingMarks).values({ userId, sessionId, messageId, at }).onConflictDoUpdate({ target: [readingMarks.userId, readingMarks.sessionId], set: { messageId, at } });
  }

  async prompts(userId: string): Promise<SavedPrompt[]> {
    const rows = await this.db.select().from(savedPrompts).where(eq(savedPrompts.userId, userId)).orderBy(savedPrompts.name).all();
    return rows.map(({ userId: _user, ...prompt }) => prompt);
  }

  /** Null when there is no such prompt to change, or no room for another. */
  async savePrompt(userId: string, id: string | null, draft: SavedPromptDraft): Promise<SavedPrompt | null> {
    const mine = await this.prompts(userId);
    const old = id ? mine.find((p) => p.id === id) : undefined;
    if (id ? !old : mine.length >= MAX_SAVED_PROMPTS) return null;
    const saved = { id: old?.id ?? newId(), createdAt: old?.createdAt ?? Date.now(), ...draft };
    await this.db.insert(savedPrompts).values({ userId, ...saved }).onConflictDoUpdate({ target: savedPrompts.id, set: draft });
    return saved;
  }

  async removePrompt(userId: string, id: string): Promise<void> {
    await this.db.delete(savedPrompts).where(and(eq(savedPrompts.userId, userId), eq(savedPrompts.id, id)));
  }

  async tidy(): Promise<void> {
    await this.db.delete(readingMarks).where(lt(readingMarks.at, Date.now() - MARK_KEPT_MS));
  }
}
