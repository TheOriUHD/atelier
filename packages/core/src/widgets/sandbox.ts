/**
 * Tries a widget's script on the server, sealed off: QuickJS in WebAssembly, with memory and time limits and no way out but
 * the few calls the runtime makes (packages/protocol/src/widget-runtime.ts). The devices run the same runtime.
 */
import variant from '@jitl/quickjs-singlefile-mjs-release-sync';
import { WIDGET_ICONS, WIDGET_RUNTIME, WIDGET_SIZES, type WidgetAnswer, type WidgetSize } from '@atelier/protocol';
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSWASMModule } from 'quickjs-emscripten-core';

const MEMORY = 48 * 1024 * 1024;
const STEP_MS = 1_000;
/** All a script may compute in one trial: it runs on the server's own thread, where everybody waits for it. */
const BUDGET_MS = 4_000;
const TOTAL_MS = 25_000;

let engine: Promise<QuickJSWASMModule> | undefined;

export interface WidgetNode {
  t: string;
  p: Record<string, unknown>;
  c: WidgetNode[];
}

export interface WidgetAbout {
  hosts: string[];
  refresh: number;
  loads: boolean;
  actions: string[];
  state: unknown;
}

export interface WidgetHost {
  /** Gets an address the script asks for; its hosts are checked before. Throws with why it can't. */
  fetch(request: { url: string; method: string; headers: Record<string, string>; body?: string }, about: WidgetAbout): Promise<WidgetAnswer>;
  now(): number;
  locale: string;
  timeZone: string;
}

/** What the script may have of Node's Intl, by name: this call runs outside the sealed engine, so nothing else may be reached through it. */
const FORMATS = { DateTimeFormat: Intl.DateTimeFormat, NumberFormat: Intl.NumberFormat, RelativeTimeFormat: Intl.RelativeTimeFormat, PluralRules: Intl.PluralRules, ListFormat: Intl.ListFormat };
const METHODS = ['format', 'formatToParts', 'select', 'resolvedOptions'];

/** QuickJS has no Intl: the script's dates and numbers are written by Node's, as the devices write them by their own. */
const INTL = `(function (G) {
  var ask = G.__intl;
  function make(kind) { return function (locale, options) { var o = JSON.stringify(options || {}), l = JSON.stringify(locale === undefined ? null : locale);
    this.format = function (a, b) { return JSON.parse(ask(kind, l, o, JSON.stringify([a instanceof Date ? a.getTime() : a === undefined && kind === 'DateTimeFormat' ? Date.now() : a, b instanceof Date ? b.getTime() : b]), 'format')); };
    this.formatToParts = function (a) { return JSON.parse(ask(kind, l, o, JSON.stringify([a instanceof Date ? a.getTime() : a]), 'formatToParts')); };
    this.select = function (a) { return JSON.parse(ask(kind, l, o, JSON.stringify([a]), 'select')); };
    this.resolvedOptions = function () { return JSON.parse(ask(kind, l, o, '[]', 'resolvedOptions')); }; }; }
  var I = {}; ['DateTimeFormat', 'NumberFormat', 'RelativeTimeFormat', 'PluralRules', 'ListFormat'].forEach(function (k) { var C = make(k); I[k] = function (l, o) { return new C(l, o); }; });
  G.Intl = I; delete G.__intl;
  Number.prototype.toLocaleString = function (l, o) { return I.NumberFormat(l, o).format(Number(this)); };
  function date(defaults) { return function (l, o) { o = Object.assign({}, o || {}); if (!['weekday', 'year', 'month', 'day', 'hour', 'minute', 'second', 'dateStyle', 'timeStyle'].some(function (k) { return o[k] !== undefined; })) Object.assign(o, defaults); return I.DateTimeFormat(l, o).format(this); }; }
  var d = { year: 'numeric', month: 'numeric', day: 'numeric' }, t = { hour: 'numeric', minute: 'numeric', second: 'numeric' };
  Date.prototype.toLocaleDateString = date(d); Date.prototype.toLocaleTimeString = date(t); Date.prototype.toLocaleString = date(Object.assign({}, d, t));
})(globalThis);`;

const TOO_LONG = 'It computed for more than a second without an end: is there an endless loop?';

class Run {
  private vm: QuickJSContext;
  private until = 0;
  private left = BUDGET_MS;
  private effects = new Set<Promise<void>>();
  private ended: ((r: { ok: boolean; value: unknown }) => void) | null = null;
  about: WidgetAbout = { hosts: [], refresh: 60, loads: false, actions: [], state: {} };

  constructor(quickjs: QuickJSWASMModule, private readonly host: WidgetHost) {
    const runtime = quickjs.newRuntime({ memoryLimitBytes: MEMORY, maxStackSizeBytes: 512 * 1024 });
    runtime.setInterruptHandler(() => Date.now() > this.until);
    this.vm = runtime.newContext();
    const vm = this.vm;
    const give = (name: string, fn: Parameters<QuickJSContext['newFunction']>[1]) => {
      const f = vm.newFunction(name, fn);
      vm.setProp(vm.global, name, f);
      f.dispose();
    };
    give('__emit', (id, kind, json) => this.emitted(vm.getNumber(id), vm.getString(kind), vm.getString(json)));
    give('__intl', (kind, locale, options, args, method) => {
      const read = (h: typeof kind) => JSON.parse(vm.getString(h)) as unknown;
      const name = vm.getString(kind);
      const o = read(options) as Record<string, unknown>;
      if (name === 'DateTimeFormat' && !o.timeZone) o.timeZone = this.host.timeZone;
      const Format = Object.hasOwn(FORMATS, name) ? (FORMATS as unknown as Record<string, new (l: unknown, o: unknown) => Record<string, (...a: unknown[]) => unknown>>)[name] : undefined;
      const how = vm.getString(method);
      if (!Format || !METHODS.includes(how)) throw new Error('Intl has no such format.');
      const made = new Format(read(locale) ?? this.host.locale, o);
      const values = (read(args) as unknown[]).map((a) => a ?? undefined);
      return vm.newString(JSON.stringify(made[how]!(...values)));
    });
    this.eval(INTL);
    this.eval(WIDGET_RUNTIME);
  }

  load(code: string): void {
    this.eval(code, 'widget.js');
    this.about = JSON.parse(this.call('__about', JSON.stringify(Object.keys(WIDGET_ICONS))) as string) as WidgetAbout;
  }

  /** Lets the script compute for a moment, out of what it has left. */
  private timed<T>(run: () => T): T {
    if (this.left <= 0) throw new Error(TOO_LONG);
    const start = Date.now();
    this.until = start + Math.min(STEP_MS, this.left);
    try {
      return run();
    } finally {
      this.left -= Date.now() - start;
    }
  }

  eval(code: string, file = 'runtime.js'): void {
    const r = this.timed(() => this.vm.evalCode(code, file));
    if (r.error) this.raise(r.error);
    else r.value.dispose();
  }

  call(name: string, ...args: (string | number | boolean)[]): unknown {
    const vm = this.vm;
    const fn = vm.getProp(vm.global, name);
    const handles = args.map((a) => (typeof a === 'string' ? vm.newString(a) : typeof a === 'number' ? vm.newNumber(a) : a ? vm.true : vm.false));
    let r: ReturnType<QuickJSContext['callFunction']>;
    try {
      r = this.timed(() => vm.callFunction(fn, vm.undefined, ...handles));
    } finally {
      fn.dispose();
      for (const h of handles) if (h !== vm.true && h !== vm.false) h.dispose();
    }
    if (r.error) return this.raise(r.error);
    const value = vm.dump(r.value) as unknown;
    r.value.dispose();
    return value;
  }

  private raise(error: Parameters<QuickJSContext['dump']>[0]): never {
    const e = this.vm.dump(error) as { name?: string; message?: string; stack?: string } | string;
    error.dispose();
    if (typeof e === 'string') throw new Error(e);
    if (e.message === 'interrupted') throw new Error(TOO_LONG);
    const line = /widget\.js:(\d+)/.exec(e.stack ?? '')?.[1];
    throw new Error(`${e.name ?? 'Error'}: ${e.message ?? ''}${line ? ` (line ${line})` : ''}`);
  }

  private emitted(id: number, kind: string, json: string): void {
    const value = JSON.parse(json) as unknown;
    if (id === 0) return this.ended?.({ ok: kind === 'done', value });
    const answer = (async () => {
      try {
        if (kind === 'ask') return { ok: true, value: { text: 'A short answer from the model.' } };
        return { ok: true, value: await this.host.fetch(value as Parameters<WidgetHost['fetch']>[0], this.about) };
      } catch (e) {
        return { ok: false, value: e instanceof Error ? e.message : String(e) };
      }
    })().then(({ ok, value }) => {
      this.call('__settle', id, ok, JSON.stringify(value));
      this.jobs();
    });
    this.effects.add(answer);
    void answer.finally(() => this.effects.delete(answer)).catch(() => {});
  }

  private jobs(): void {
    const r = this.timed(() => this.vm.runtime.executePendingJobs());
    if (r.error) this.raise(r.error);
  }

  /** load or an action, to its end. */
  async start(kind: 'load' | 'action', ctx: object, name = '', arg: unknown = null): Promise<{ data?: unknown; state?: Record<string, unknown> }> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const end = new Promise<{ ok: boolean; value: unknown }>((resolve) => {
        this.ended = resolve;
        timer = setTimeout(() => resolve({ ok: false, value: `${kind === 'load' ? 'load' : `The action "${name}"`} never ended (20 seconds).` }), 20_000);
      });
      this.call('__start', kind, JSON.stringify(ctx), name, JSON.stringify(arg ?? null));
      this.jobs();
      const { ok, value } = await end;
      if (!ok) throw new Error(String(value));
      return value as { data?: unknown; state?: Record<string, unknown> };
    } finally {
      clearTimeout(timer);
      this.ended = null;
    }
  }

  async dispose(): Promise<void> {
    await Promise.race([Promise.allSettled([...this.effects]), new Promise((r) => setTimeout(r, 200))]);
    // Freed only when nothing can call into it any more; an answer still on its way keeps it until then.
    if (this.effects.size) return void Promise.allSettled([...this.effects]).then(() => this.dispose());
    const runtime = this.vm.runtime;
    try {
      this.vm.dispose();
      runtime.dispose();
    } catch {
      // QuickJS complains about values a script still holds; the whole engine goes with them.
      engine = undefined;
    }
  }
}

export interface WidgetTrial {
  /** It can't be shown at all. */
  broken: string | null;
  /** What to put right, each once. */
  problems: string[];
  about: WidgetAbout;
  /** What each size says, in words, with its first data. */
  shows: Partial<Record<WidgetSize, string>>;
}

const words = (n: WidgetNode): string =>
  n.t === 'Text' ? String(n.p.text) : n.t === 'Icon' ? `[${String(n.p.name)}]` : n.t === 'Time' ? `[${String(n.p.style ?? 'time')}]` : n.t === 'Chart' ? `[${String(n.p.type ?? 'bar')} chart of ${(n.p.values as unknown[]).length}]` : n.t === 'Button' ? `(${n.c.map(words).join(' ') || String(n.p.do)})` : (n.t === 'Ring' || n.t === 'Bar' ? `[${n.t.toLowerCase()} ${Math.round(Number(n.p.value ?? 0) * 100)}%] ` : '') + n.c.map(words).filter(Boolean).join(n.t === 'VStack' ? ' / ' : ' ');

function buttons(n: WidgetNode, found: { do: string; with: unknown }[] = []): { do: string; with: unknown }[] {
  if (n.t === 'Button' && !found.some((b) => b.do === n.p.do && JSON.stringify(b.with) === JSON.stringify(n.p.with))) found.push({ do: String(n.p.do), with: n.p.with });
  for (const c of n.c) buttons(c, found);
  return found;
}

/** Runs a script as the devices will: every size before and after its load, each button, and the next morning. */
export async function tryWidget(code: string, host: WidgetHost, feed: unknown = null): Promise<WidgetTrial> {
  const trial: WidgetTrial = { broken: null, problems: [], about: { hosts: [], refresh: 60, loads: false, actions: [], state: {} }, shows: {} };
  const say = (text: string) => void (trial.problems.length < 14 && !trial.problems.includes(text) && trial.problems.push(text));
  let run: Run;
  try {
    run = new Run(await (engine ??= newQuickJSWASMModuleFromVariant(variant)), host);
  } catch (e) {
    engine = undefined;
    throw e;
  }
  const sizes = Object.keys(WIDGET_SIZES) as WidgetSize[];
  const deadline = Date.now() + TOTAL_MS;
  const context = (size: WidgetSize, more: object) => {
    const now = host.now();
    return { state: {}, data: null, feed, size, ...WIDGET_SIZES[size], now, today: new Intl.DateTimeFormat('en-CA', { timeZone: host.timeZone }).format(now), locale: host.locale, timeZone: host.timeZone, error: null, ...more };
  };
  // One endless loop is enough to know: every further try would hold the server up again.
  let endless = false;
  const look = (size: WidgetSize, more: object, when: string): WidgetNode | null => {
    if (endless) return null;
    try {
      const { tree, notes } = JSON.parse(run.call('__view', JSON.stringify(context(size, more))) as string) as { tree: WidgetNode; notes: string[] };
      notes.forEach(say);
      const { wrong } = JSON.parse(run.call('__measure', JSON.stringify(tree), WIDGET_SIZES[size].width, WIDGET_SIZES[size].height) as string) as { wrong: string[] };
      wrong.forEach((w) => say(`${size}${when}: ${w}`));
      return tree;
    } catch (e) {
      endless = (e as Error).message === TOO_LONG;
      say(`${size}${when}: view fails: ${(e as Error).message}`);
      return null;
    }
  };
  try {
    try {
      run.load(code);
    } catch (e) {
      trial.broken = (e as Error).message;
      return trial;
    }
    trial.about = run.about;
    let data: unknown = null;
    if (run.about.loads) {
      for (const size of sizes) look(size, {}, ' before the first data');
      try {
        data = (await run.start('load', context('medium', {}))).data;
      } catch (e) {
        say(`load fails: ${(e as Error).message}`);
      }
    }
    const taps: { do: string; with: unknown; size: WidgetSize }[] = [];
    for (const size of sizes) {
      const tree = look(size, { data }, '');
      if (!tree) continue;
      trial.shows[size] = words(tree).replace(/\s+/g, ' ').slice(0, 400);
      for (const b of buttons(tree)) if (!taps.some((t) => t.do === b.do)) taps.push({ ...b, size });
      if (buttons(tree).length && (size === 'rectangular' || size === 'circular')) say(`${size}: the lock screen has no buttons; show only values there.`);
    }
    for (const tap of taps.slice(0, 12)) {
      if (endless || Date.now() > deadline) break;
      try {
        const { state } = await run.start('action', context(tap.size, { data }), tap.do, tap.with);
        look(tap.size, { data, state }, ` after "${tap.do}"`);
        const tomorrow = host.now() + 86_400_000;
        look(tap.size, { data, state, now: tomorrow, today: new Intl.DateTimeFormat('en-CA', { timeZone: host.timeZone }).format(tomorrow) }, ` the day after "${tap.do}"`);
      } catch (e) {
        say(`The action "${tap.do}" fails: ${(e as Error).message}`);
      }
    }
    if (trial.problems.length && sizes.every((s) => trial.shows[s] === undefined)) trial.broken = trial.problems[0]!;
    return trial;
  } finally {
    await run.dispose();
  }
}
