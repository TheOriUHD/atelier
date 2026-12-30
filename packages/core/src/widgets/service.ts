/**
 * Widgets (ARCHITECTURE › Widgets): the artifacts of type `widget` as a person's devices get them, with what was set in
 * each kept the same on all of them, and the two things a widget may ask the server for: a page and a model's answer.
 */
import { and, desc, eq, gt, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { WIDGET_ASKS_PER_DAY, WIDGET_FETCH_MAX, widgetMayLoad, type WidgetAnswer, type WidgetCopy, type WidgetFetch, type WidgetSummary, type WidgetSync } from '@atelier/protocol';
import type { ArtifactRepo } from '../artifacts/artifact-repo.ts';
import { notTemporary } from '../sessions/temporary.ts';
import type { Db } from '../store/db.ts';
import { artifacts, authSessions, sessions, widgetOffers, widgetStates } from '../store/schema.ts';
import { resolvePublicHost, type Lookup, type PinnedInit } from '../tools/address-guard.ts';
import { readCapped } from '../tools/web-fetch.ts';
import { tryWidget, type WidgetTrial } from './sandbox.ts';

export class WidgetError extends Error {}

export interface WidgetDeps {
  db: Db;
  artifacts: ArtifactRepo;
  fetch(url: string, init: PinnedInit): Promise<Response>;
  lookup?: Lookup;
  /** Whether the admin lets Atelier read the web at all. */
  mayRead(): boolean;
  /** A short answer from the person's model; null when none can. */
  ask(userId: string, sessionId: string, prompt: string, system: string | undefined, signal: AbortSignal): Promise<string | null>;
  changed(userId: string): void;
  /** This computer can show widgets itself: the desktop app on a Mac. */
  here?: boolean;
  now?(): number;
}

/** The least time between two offers to one person; it doubles with each one that came to nothing. */
export const OFFER_EVERY_MS = 14 * 24 * 3600_000;

/** Headers a widget may set: none that carry a sign-in. */
const HEADERS = new Set(['accept', 'accept-language', 'content-type']);

export class WidgetService {
  /** The hosts each version of a widget names, so its preview's requests don't run it again. */
  private readonly hosts = new Map<string, string[]>();

  constructor(private readonly deps: WidgetDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  touched(userId: string): void {
    this.deps.changed(userId);
  }

  /** The conversation a widget was made in, for whether this device may see it. */
  async sessionOf(userId: string, id: string): Promise<string> {
    return (await this.own(userId, id)).artifact.sessionId;
  }

  async list(userId: string): Promise<WidgetSummary[]> {
    const rows = await this.deps.db
      .select({ id: artifacts.id, title: artifacts.title, updatedAt: artifacts.updatedAt })
      .from(artifacts)
      .innerJoin(sessions, eq(sessions.id, artifacts.sessionId))
      .where(and(eq(sessions.userId, userId), eq(artifacts.type, 'widget'), notTemporary()))
      .orderBy(desc(artifacts.updatedAt))
      .limit(100)
      .all();
    return Promise.all(rows.map(async (r) => ({ ...r, version: (await this.deps.artifacts.latest(r.id)).version })));
  }

  /**
   * Whether the assistant may offer to make a widget of this chat, and if so, that it did. Offers stay rare whatever a
   * model thinks fits: once in a chat, not where one was made already, only for people with a device that shows widgets,
   * and two weeks apart at least; twice as long after each offer in a row that wasn't taken.
   */
  async mayOffer(userId: string, sessionId: string): Promise<boolean> {
    if (!(await this.hasDevice(userId))) return false;
    const made = await this.deps.db
      .select({ sessionId: artifacts.sessionId, at: artifacts.createdAt })
      .from(artifacts)
      .innerJoin(sessions, eq(sessions.id, artifacts.sessionId))
      .where(and(eq(sessions.userId, userId), eq(artifacts.type, 'widget')))
      .all();
    if (made.some((w) => w.sessionId === sessionId)) return false;
    const before = await this.deps.db.select().from(widgetOffers).where(eq(widgetOffers.userId, userId)).orderBy(desc(widgetOffers.at)).limit(20).all();
    if (before.some((o) => o.sessionId === sessionId)) return false;
    const taken = before.findIndex((o) => made.some((w) => w.sessionId === o.sessionId && w.at >= o.at));
    const passed = taken < 0 ? before.length : taken;
    const last = before[0];
    if (last && this.now() - last.at < OFFER_EVERY_MS * 2 ** Math.max(0, passed - 1)) return false;
    // Two replies at once: the first one has it.
    const kept = await this.deps.db.insert(widgetOffers).values({ sessionId, userId, at: this.now() }).onConflictDoNothing().returning({ id: widgetOffers.sessionId });
    return kept.length > 0;
  }

  private async hasDevice(userId: string): Promise<boolean> {
    if (this.deps.here) return true;
    const signedIn = await this.deps.db
      .select({ kind: authSessions.clientKind, agent: authSessions.userAgent })
      .from(authSessions)
      .where(and(eq(authSessions.userId, userId), gt(authSessions.expiresAt, this.now())))
      .all();
    return signedIn.some((s) => s.kind === 'mobile' || (s.kind === 'desktop' && /Mac/.test(s.agent)));
  }

  private async own(userId: string, id: string) {
    const row = await this.deps.db
      .select({ artifact: artifacts, state: widgetStates })
      .from(artifacts)
      .innerJoin(sessions, eq(sessions.id, artifacts.sessionId))
      .leftJoin(widgetStates, eq(widgetStates.artifactId, artifacts.id))
      .where(and(eq(artifacts.id, id), eq(artifacts.type, 'widget'), eq(sessions.userId, userId)))
      .get();
    if (!row) throw new WidgetError('This widget no longer exists.');
    return row;
  }

  private async keep(id: string, set: Partial<typeof widgetStates.$inferInsert>): Promise<void> {
    await this.deps.db.insert(widgetStates).values({ artifactId: id, ...set }).onConflictDoUpdate({ target: widgetStates.artifactId, set });
  }

  /** Takes what was set on a device and gives back the widget as it stands; the later of the two sides stays. */
  async sync(userId: string, input: WidgetSync): Promise<WidgetCopy> {
    const { artifact, state } = await this.own(userId, input.id);
    // A device whose clock runs ahead can't keep winning for ever.
    const at = Math.min(input.stateAt ?? 0, this.now());
    let kept = { state: state?.state ?? null, stateAt: state?.stateAt ?? 0 };
    if (input.state !== undefined && at > kept.stateAt) {
      requireJson(input.state);
      kept = { state: input.state, stateAt: at };
      await this.keep(input.id, kept);
      this.deps.changed(userId);
    }
    const latest = await this.deps.artifacts.latest(input.id);
    return { id: artifact.id, title: artifact.title, version: latest.version, updatedAt: artifact.updatedAt, code: latest.content, ...kept, feed: state?.feed ?? null, feedAt: state?.feedAt ?? 0 };
  }

  /** The Widget tool's `data`: tried with the script first, so a wrong shape comes back to the assistant and not to the person. */
  async setFeed(userId: string, id: string, feed: string, locale: { locale: string; timeZone: string }): Promise<WidgetTrial & { title: string }> {
    const { artifact } = await this.own(userId, id);
    requireJson(feed);
    const latest = await this.deps.artifacts.latest(id);
    const trial = await this.attempt(latest.content, locale, async () => false, JSON.parse(feed));
    await this.keep(id, { feed, feedAt: this.now() });
    this.deps.changed(userId);
    return { ...trial, title: artifact.title };
  }

  /** Runs a script once. `mayFetch`: whether an address may be read for it without anyone being asked. */
  attempt(code: string, person: { locale: string; timeZone: string }, mayFetch: (url: string) => Promise<boolean>, feed: unknown = null): Promise<WidgetTrial> {
    return tryWidget(
      code,
      {
        now: () => this.now(),
        ...person,
        fetch: async (request, about) => {
          if (request.method !== 'GET') return { status: 200, body: '{}' };
          if (widgetMayLoad(request.url, about.hosts) && !(await mayFetch(request.url))) throw new Error('its address could not be read here, so the data is untested');
          return this.read(request, about.hosts);
        },
      },
      feed,
    );
  }

  /** A page for a widget's preview: only from the hosts its script names, and where the person's rules let the web be read without asking. */
  async fetch(userId: string, input: WidgetFetch, mayFetch: (sessionId: string, url: string) => Promise<boolean>): Promise<WidgetAnswer> {
    const { artifact } = await this.own(userId, input.id);
    const latest = await this.deps.artifacts.latest(artifact.id);
    const key = `${artifact.id}:${latest.version}`;
    let hosts = this.hosts.get(key);
    if (!hosts) {
      hosts = (await this.attempt(latest.content, { locale: 'en', timeZone: 'UTC' }, async () => false)).about.hosts;
      if (this.hosts.size > 200) this.hosts.clear();
      this.hosts.set(key, hosts);
    }
    if (widgetMayLoad(input.url, hosts) && !(await mayFetch(artifact.sessionId, input.url))) throw new WidgetError('Your permission rules don’t let this address be read without asking.');
    return this.read(input, hosts);
  }

  private async read(input: { url: string; method: string; headers: Record<string, string>; body?: string }, hosts: string[]): Promise<WidgetAnswer> {
    if (!this.deps.mayRead()) throw new WidgetError('Reading the web is turned off on this server.');
    if (!widgetMayLoad(input.url, hosts)) throw new WidgetError(`${URL.parse(input.url)?.hostname ?? input.url} is not in the widget's hosts (only HTTPS addresses of those can be read).`);
    const url = new URL(input.url);
    const pin = await resolvePublicHost(url.hostname, false, this.deps.lookup);
    const res = await this.deps.fetch(url.href, {
      method: input.method,
      redirect: 'manual',
      pin,
      signal: AbortSignal.timeout(10_000),
      headers: { 'User-Agent': 'Atelier Widget', ...Object.fromEntries(Object.entries(input.headers).filter(([k]) => HEADERS.has(k.toLowerCase()))) },
      ...(input.method === 'POST' && input.body !== undefined ? { body: input.body } : {}),
    });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (location) throw new WidgetError(`${url.href} moved to ${new URL(location, url).href}: use that address.`);
    const bytes = await readCapped(res, WIDGET_FETCH_MAX);
    if (!bytes) throw new WidgetError('The answer is too large for a widget (2 MB at most).');
    return { status: res.status, body: new TextDecoder().decode(bytes) };
  }

  /** A widget's `ask`, counted per widget and day. */
  async ask(userId: string, id: string, prompt: string, system?: string): Promise<string> {
    const { artifact } = await this.own(userId, id);
    const day = new Date(this.now()).toISOString().slice(0, 10);
    await this.deps.db.insert(widgetStates).values({ artifactId: id }).onConflictDoNothing();
    // Counted in one step: many questions at once can't all see the same number.
    const counted = await this.deps.db
      .update(widgetStates)
      .set({ asked: sql`CASE WHEN ${widgetStates.askedOn} = ${day} THEN ${widgetStates.asked} + 1 ELSE 1 END`, askedOn: day })
      .where(and(eq(widgetStates.artifactId, id), or(isNull(widgetStates.askedOn), ne(widgetStates.askedOn, day), lt(widgetStates.asked, WIDGET_ASKS_PER_DAY))))
      .returning({ asked: widgetStates.asked });
    if (!counted.length) throw new WidgetError(`This widget has asked ${WIDGET_ASKS_PER_DAY} times today, the most it may.`);
    const text = await this.deps.ask(userId, artifact.sessionId, prompt, system, AbortSignal.timeout(25_000));
    if (text === null) throw new WidgetError('No model can answer right now.');
    return text;
  }
}

function requireJson(text: string): void {
  try {
    JSON.parse(text);
  } catch {
    throw new WidgetError('That is not JSON.');
  }
}
