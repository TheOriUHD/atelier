/**
 * Widgets (ARCHITECTURE › Widgets): the artifacts of type `widget` as a person's devices get them, with what was set in
 * each kept the same on all of them, and the two things a widget may ask the server for: a page and a model's answer.
 */
import { and, desc, eq } from 'drizzle-orm';
import { WIDGET_ASKS_PER_DAY, WIDGET_FETCH_MAX, widgetMayLoad, type WidgetAnswer, type WidgetCopy, type WidgetFetch, type WidgetSummary, type WidgetSync } from '@atelier/protocol';
import type { ArtifactRepo } from '../artifacts/artifact-repo.ts';
import { notTemporary } from '../sessions/temporary.ts';
import type { Db } from '../store/db.ts';
import { artifacts, sessions, widgetStates } from '../store/schema.ts';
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
  now?(): number;
}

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

  /** A page for a widget's preview: only from the hosts its script names. */
  async fetch(userId: string, input: WidgetFetch): Promise<WidgetAnswer> {
    const { artifact } = await this.own(userId, input.id);
    const latest = await this.deps.artifacts.latest(artifact.id);
    const key = `${artifact.id}:${latest.version}`;
    let hosts = this.hosts.get(key);
    if (!hosts) {
      hosts = (await this.attempt(latest.content, { locale: 'en', timeZone: 'UTC' }, async () => false)).about.hosts;
      if (this.hosts.size > 200) this.hosts.clear();
      this.hosts.set(key, hosts);
    }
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
    const { artifact, state } = await this.own(userId, id);
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const asked = state?.askedOn === day ? state.asked : 0;
    if (asked >= WIDGET_ASKS_PER_DAY) throw new WidgetError(`This widget has asked ${WIDGET_ASKS_PER_DAY} times today, the most it may.`);
    await this.keep(id, { askedOn: day, asked: asked + 1 });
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
