/**
 * A widget's preview: the script runs here, in the frame without an origin, on the same runtime as on the devices
 * (packages/protocol/src/widget-runtime.ts), and is drawn in the sizes a Home Screen has. What it asks for (a page, the
 * model) goes to the app around the frame, which decides. Taps work and are forgotten: the person's own counts stay on
 * their devices.
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import * as Lucide from 'lucide-react';
import { WIDGET_ICONS } from '../../protocol/src/widget-runtime.ts';
import { WIDGET_RUNTIME, WIDGET_SIZES, type WidgetSize } from '../../protocol/src/index.ts';

type Paint = string | { light: string; dark: string };
interface Node {
  t: string;
  p: Record<string, unknown> & { padding?: { top: number; bottom: number; left: number; right: number }; color?: Paint; background?: Paint | Paint[] };
  c: Node[];
}
interface Outcome {
  ok: boolean;
  value: unknown;
}

const NAMED: Record<string, [string, string]> = {
  ink: ['#1c1b19', '#f5f3ee'], muted: ['#6f6b64', '#a8a39a'], faint: ['#1c1b191f', '#f5f3ee29'], accent: ['#c15f3c', '#d97757'], paper: ['#ffffff', '#1f1e1c'],
  red: ['#e5383b', '#ff5a5f'], orange: ['#e8790c', '#ff9f2e'], yellow: ['#e0a800', '#ffd43b'], green: ['#2b9348', '#4ccb6c'], mint: ['#00a99d', '#5fe0d3'], teal: ['#0f8fa3', '#4bc4d8'], blue: ['#0a78e6', '#3d9bff'], indigo: ['#5552d6', '#7d7aff'], purple: ['#a14ad0', '#c77dff'], pink: ['#e0326c', '#ff5c93'], brown: ['#96714f', '#b9936c'], gray: ['#8a8a8e', '#98989d'],
  white: ['#ffffff', '#ffffff'], black: ['#000000', '#000000'], clear: ['transparent', 'transparent'],
};

const one = (c: Paint, dark: boolean): string => {
  if (typeof c !== 'string') return one(dark ? c.dark : c.light, dark);
  return NAMED[c]?.[dark ? 1 : 0] ?? c;
};
const paint = (c: Paint | Paint[], dark: boolean) => (Array.isArray(c) ? `linear-gradient(${c.map((x) => one(x, dark)).join(', ')}${c.length === 1 ? `, ${one(c[0]!, dark)}` : ''})` : one(c, dark));
const FONTS: Record<string, string> = { rounded: 'ui-rounded, "SF Pro Rounded", Inter, system-ui, sans-serif', serif: 'ui-serif, Georgia, serif', mono: 'ui-monospace, Menlo, monospace' };
const WEIGHTS: Record<string, number> = { light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800 };
const FLEX: Record<string, string> = { left: 'flex-start', top: 'flex-start', right: 'flex-end', bottom: 'flex-end', center: 'center' };
const icon = (name: string) => (Lucide as unknown as Record<string, Lucide.LucideIcon>)[({ dice: 'Dices', gamepad: 'Gamepad2', undo: 'Undo2', banknote: 'Banknote' } as Record<string, string>)[name] ?? name.replace(/(^|-)([a-z0-9])/g, (_, __, l: string) => l.toUpperCase())] ?? Lucide.Circle;

function sides(align: unknown): { h: string; v: string } {
  const a = typeof align === 'string' ? align.split(/[\s-]+/) : [];
  return { h: a.find((x) => x === 'left' || x === 'right') ?? 'center', v: a.find((x) => x === 'top' || x === 'bottom') ?? 'center' };
}

function clock(at: number, style: unknown, now: number): string {
  const s = Math.abs(Math.round((at - now) / 1000));
  if (style === 'timer') return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
  if (style === 'date') return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  if (style === 'time') return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const [n, unit] = s < 3600 ? [Math.round(s / 60), 'minute'] : s < 86_400 ? [Math.round(s / 3600), 'hour'] : [Math.round(s / 86_400), 'day'];
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(at < now ? -(n as number) : (n as number), unit as Intl.RelativeTimeFormatUnit);
}

/** As on the device: what holds something that takes all the room takes it too, unless it has a size of its own. */
function grows(n: Node, way: 'width' | 'height'): boolean {
  if (n.p[way] !== undefined || n.t === 'Ring') return false;
  if (n.p.grow === true || n.p.grow === way) return true;
  if (way === 'width' && ['Bar', 'Chart', 'Grid', 'Image'].includes(n.t)) return true;
  const along = way === 'width' ? n.t === 'HStack' || n.t === 'Button' || n.t === 'Link' : n.t === 'VStack';
  return n.c.some((c) => (c.t === 'Spacer' ? along : grows(c, way)));
}

function Draw({ n, dark, inside, tap, size }: { n: Node; dark: boolean; inside: 'row' | 'column' | 'stack'; tap(name: string, arg: unknown): void; size: number }) {
  const p = n.p;
  const own = n.t === 'Ring' ? size : ((p.size as number) ?? size);
  const { h, v } = sides(p.align);
  const wide = grows(n, 'width');
  const tall = grows(n, 'height');
  const row = n.t === 'HStack';
  const style: React.CSSProperties = {
    boxSizing: 'border-box',
    minWidth: 0,
    ...(p.padding ? { padding: `${p.padding.top}px ${p.padding.right}px ${p.padding.bottom}px ${p.padding.left}px` } : {}),
    ...(p.background !== undefined ? { background: paint(p.background, dark) } : {}),
    ...(p.radius !== undefined ? { borderRadius: p.radius === 'round' ? 999 : (p.radius as number), overflow: 'hidden' } : {}),
    ...(p.width !== undefined ? { width: p.width as number, flexShrink: 0 } : {}),
    ...(p.height !== undefined ? { height: p.height as number, flexShrink: 0 } : {}),
    ...(p.opacity !== undefined ? { opacity: p.opacity as number } : {}),
    ...(p.border ? { border: `${(p.border as { width: number }).width}px solid ${one((p.border as { color: Paint }).color, dark)}` } : {}),
    ...(p.color !== undefined && !['Bar', 'Ring', 'Chart'].includes(n.t) ? { color: one(p.color, dark) } : {}),
    ...(p.size !== undefined && n.t !== 'Ring' ? { fontSize: own } : {}),
    ...(p.weight ? { fontWeight: WEIGHTS[p.weight as string] ?? 400 } : {}),
    ...(p.font ? { fontFamily: FONTS[p.font as string] } : {}),
    ...(inside === 'row' ? { ...(wide ? { flex: '1 1 0' } : {}), ...(tall ? { alignSelf: 'stretch' } : {}) } : { ...(wide ? { alignSelf: 'stretch' } : {}), ...(tall ? { flex: '1 1 0', minHeight: 0 } : {}) }),
  };
  const kids = (dir: 'row' | 'column' | 'stack', s = own) => n.c.map((c, i) => <Draw key={i} n={c} dark={dark} inside={dir} tap={tap} size={s} />);
  const flex = (dir: 'row' | 'column'): React.CSSProperties => ({ display: 'flex', flexDirection: dir, gap: (p.gap as number) ?? 6, alignItems: dir === 'row' ? FLEX[v] : FLEX[h], justifyContent: dir === 'row' ? FLEX[h] : FLEX[v] });
  const label = p.label as string | undefined;
  switch (n.t) {
    case 'Text': {
      const lines = p.fit ? 1 : (p.lines as number | undefined);
      return (
        <div aria-label={label} style={{ lineHeight: 1.2, textAlign: ((p.textAlign ?? (p.align ? h : undefined)) as React.CSSProperties['textAlign']) ?? undefined, ...(lines ? { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden', wordBreak: lines === 1 ? 'break-all' : undefined } : {}), ...(p.caps ? { textTransform: 'uppercase' } : {}), ...(p.strike ? { textDecoration: 'line-through' } : {}), fontVariantNumeric: 'tabular-nums', ...style }}>
          {p.text as string}
        </div>
      );
    }
    case 'Time':
      return <Clock at={p.at as number} kind={p.style} style={{ lineHeight: 1.2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', ...style }} />;
    case 'Icon': {
      const heavy = p.weight === 'bold' || p.weight === 'heavy';
      return React.createElement(icon(p.name as string), { 'aria-label': label, 'aria-hidden': !label, size: own * 1.15, strokeWidth: heavy ? 2.75 : 2, fill: p.fill ? 'currentColor' : 'none', style: { ...style, flexShrink: 0 } });
    }
    case 'Image':
      // The frame loads nothing from the web: the picture itself shows on the device.
      return (
        <div role="img" aria-label={label ?? 'Picture'} style={{ background: one('faint', dark), display: 'grid', placeItems: 'center', minHeight: 24, ...style }}>
          <Lucide.Image size={18} opacity={0.5} />
        </div>
      );
    case 'Spacer':
      return <div style={{ flex: '1 1 0', ...(p.min ? { flexBasis: p.min as number, flexShrink: 0 } : {}) }} />;
    case 'Divider':
      return <div style={{ alignSelf: 'stretch', background: one('faint', dark), ...(inside === 'row' ? { width: 1 } : { height: 1 }) }} />;
    case 'Bar': {
      const value = Math.max(0, Math.min(1, (p.value as number) ?? 0));
      return (
        <div role="img" aria-label={label ?? `${Math.round(value * 100)}%`} style={{ ...style, height: (p.height as number) ?? 6, borderRadius: 99, overflow: 'hidden', background: one((p.track as Paint) ?? 'faint', dark), ...(inside === 'row' ? { flex: p.width ? undefined : '1 1 0' } : { alignSelf: p.width ? undefined : 'stretch' }) }}>
          <div style={{ width: `${value * 100}%`, height: '100%', borderRadius: 99, background: one(p.color ?? 'accent', dark) }} />
        </div>
      );
    }
    case 'Ring': {
      const d = (p.size as number) ?? 44;
      const line = (p.line as number) ?? 5;
      const value = Math.max(0, Math.min(1, (p.value as number) ?? 0));
      const r = (d - line) / 2;
      return (
        <div role="img" aria-label={label ?? `${Math.round(value * 100)}%`} style={{ ...style, position: 'relative', width: d, height: d, flexShrink: 0, display: 'grid', placeItems: 'center' }}>
          <svg width={d} height={d} style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }}>
            <circle cx={d / 2} cy={d / 2} r={r} fill="none" strokeWidth={line} stroke={one((p.track as Paint) ?? 'faint', dark)} />
            {value > 0 && <circle cx={d / 2} cy={d / 2} r={r} fill="none" strokeWidth={line} strokeLinecap="round" stroke={one(p.color ?? 'accent', dark)} strokeDasharray={`${2 * Math.PI * r * value} ${2 * Math.PI * r}`} />}
          </svg>
          <div style={{ position: 'relative', display: 'grid', placeItems: 'center' }}>{kids('stack')}</div>
        </div>
      );
    }
    case 'Chart':
      return <Chart p={p} dark={dark} style={{ flex: p.height ? undefined : '1 1 0', minHeight: 24, alignSelf: 'stretch', ...(inside === 'row' ? { flex: '1 1 0' } : {}), ...style }} />;
    case 'Grid':
      return (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${(p.columns as number) ?? 2}, minmax(0, 1fr))`, gap: (p.gap as number) ?? 6, alignSelf: 'stretch', justifyItems: h === 'left' ? 'start' : h === 'right' ? 'end' : 'center', ...style }}>
          {kids('stack')}
        </div>
      );
    case 'ZStack':
      return (
        <div style={{ display: 'grid', ...style }}>
          {n.c.map((c, i) => (
            <div key={i} style={{ gridArea: '1 / 1', display: 'flex', alignItems: FLEX[v], justifyContent: FLEX[h], minWidth: 0 }}>
              <Draw n={c} dark={dark} inside="row" tap={tap} size={own} />
            </div>
          ))}
        </div>
      );
    case 'Button':
      return (
        <button type="button" aria-label={label} onClick={() => tap(p.do as string, p.with)} style={{ all: 'unset', cursor: 'pointer', ...flex('row'), ...style }}>
          {kids('row')}
        </button>
      );
    case 'Link':
      return (
        <div aria-label={label} title={p.url as string} style={{ ...flex('row'), ...style }}>
          {kids('row')}
        </div>
      );
    default:
      return (
        <div aria-label={label} style={{ ...flex(row ? 'row' : 'column'), ...style }}>
          {kids(row ? 'row' : 'column')}
        </div>
      );
  }
}

function Clock({ at, kind, style }: { at: number; kind: unknown; style: React.CSSProperties }) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (kind !== 'timer') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [kind]);
  return <div style={style}>{clock(at, kind, now)}</div>;
}

function Chart({ p, dark, style }: { p: Node['p']; dark: boolean; style: React.CSSProperties }) {
  const values = (p.values as (number | null)[]) ?? [];
  const goal = p.goal as number | undefined;
  const real = values.filter((v): v is number => v !== null);
  const bar = (p.type ?? 'bar') === 'bar';
  const top = Math.max(...real, goal ?? -Infinity, bar ? 0 : -Infinity);
  const low = bar ? Math.min(0, ...real) : Math.min(...real, goal ?? Infinity);
  const y = (v: number) => 100 - ((v - low) / (top - low || 1)) * (bar ? 100 : 92) - (bar ? 0 : 4);
  const tint = one(p.color ?? 'accent', dark);
  const step = 100 / Math.max(1, bar ? values.length : values.length - 1);
  const line = values.flatMap((v, i) => (v === null ? [] : [`${i * step},${y(v)}`]));
  const labels = p.labels as string[] | undefined;
  return (
    <div role="img" aria-label={(p.label as string) ?? 'Chart'} style={{ ...style, display: 'flex', flexDirection: 'column', gap: 3 }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ flex: '1 1 0', minHeight: 0, width: '100%', overflow: 'visible' }}>
        {bar && values.map((v, i) => v !== null && <rect key={i} x={i * step + step * 0.15} width={step * 0.7} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} fill={tint} opacity={p.highlight === undefined || p.highlight === i ? 1 : 0.35} />)}
        {p.type === 'area' && line.length > 1 && <polygon points={`${line[0]!.split(',')[0]},100 ${line.join(' ')} ${line.at(-1)!.split(',')[0]},100`} fill={tint} opacity={0.18} />}
        {!bar && <polyline points={line.join(' ')} fill="none" stroke={tint} strokeWidth={(p.line as number) ?? 2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />}
        {goal !== undefined && <line x1="0" x2="100" y1={y(goal)} y2={y(goal)} stroke={one('muted', dark)} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      </svg>
      {labels && (
        <div style={{ display: 'flex', justifyContent: bar ? 'space-around' : 'space-between', fontSize: 10, color: one('muted', dark) }}>
          {labels.map((l, i) => (
            <span key={i} style={bar ? { width: `${step}%`, textAlign: 'center' } : undefined}>{l}</span>
          ))}
        </div>
      )}
    </div>
  );
}

class Script {
  private G: Record<string, (...args: never[]) => unknown> = {};
  private ended: ((r: Outcome) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  loads = false;

  constructor(code: string, readonly effect: (kind: string, payload: unknown) => Promise<unknown>) {
    const G = this.G as Record<string, unknown>;
    G.__emit = (id: number, kind: string, json: string) => {
      if (id === 0) return this.ended?.({ ok: kind === 'done', value: JSON.parse(json) });
      this.effect(kind, JSON.parse(json)).then(
        (v) => this.call('__settle', id, true, JSON.stringify(v)),
        (e: unknown) => this.call('__settle', id, false, JSON.stringify(e instanceof Error ? e.message : String(e))),
      );
    };
    // Its names (Text, Image, fetch) would replace the page's own: they are the script's parameters instead.
    new Function('globalThis', WIDGET_RUNTIME)(G);
    const names = Object.keys(G).filter((k) => !k.startsWith('__'));
    new Function(...names, code)(...names.map((k) => G[k]));
    this.loads = (JSON.parse(this.call('__about') as string) as { loads: boolean }).loads;
  }

  call(name: string, ...args: unknown[]): unknown {
    return (this.G[name] as (...a: unknown[]) => unknown)(...args);
  }

  view(ctx: object): Node {
    return (JSON.parse(this.call('__view', JSON.stringify(ctx)) as string) as { tree: Node }).tree;
  }

  /** One after another, so two quick taps both count. */
  start<T>(kind: 'load' | 'action', ctx: () => object, name = '', arg: unknown = null): Promise<T> {
    const next = this.queue.then(async () => {
      const end = new Promise<Outcome>((resolve) => (this.ended = resolve));
      this.call('__start', kind, JSON.stringify(ctx()), name, JSON.stringify(arg ?? null));
      const { ok, value } = await end;
      if (!ok) throw new Error(String(value));
      return value as T;
    });
    this.queue = next.catch(() => {});
    return next;
  }
}

const SHOWN: { size: WidgetSize; name: string }[] = [
  { size: 'small', name: 'Small' },
  { size: 'medium', name: 'Medium' },
  { size: 'large', name: 'Large' },
  { size: 'rectangular', name: 'Lock screen' },
  { size: 'circular', name: 'Lock screen, round' },
];

interface Kept {
  state: object;
  data: unknown;
  feed: unknown;
}

function Preview({ script, dark }: { script: Script; dark: boolean }) {
  const [kept, setKept] = React.useState<Kept>({ state: {}, data: null, feed: null });
  const [ready, setReady] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // What the script gets next, also between two drawings: quick taps all count.
  const latest = React.useRef(kept);
  const put = (more: Partial<Kept>) => {
    latest.current = { ...latest.current, ...more };
    setKept(latest.current);
  };
  const context = (from: Kept, size: WidgetSize) => ({ ...from, size, ...WIDGET_SIZES[size], now: new Date().getTime(), locale: navigator.language, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, error });
  const load = () =>
    script.start<{ data: unknown }>('load', () => context(latest.current, 'medium')).then(
      (r) => {
        put({ data: r.data });
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  // It starts where the person's own widget stands, and a tap here counts there too.
  React.useEffect(() => {
    const parsed = (text: unknown) => (typeof text === 'string' ? (JSON.parse(text) as object) : null);
    void script
      .effect('copy', {})
      .then((copy) => {
        const { state, feed } = copy as { state?: string | null; feed?: string | null };
        put({ state: parsed(state) ?? {}, feed: parsed(feed) });
      })
      .catch(() => {})
      .then(() => {
        setReady(true);
        if (script.loads) void load();
      });
    // Once for each script: a new version is a new page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const tap = (size: WidgetSize) => (name: string, arg: unknown) => {
    void script.start<{ state: object; reload: boolean }>('action', () => context(latest.current, size), name, arg).then(
      (r) => {
        put({ state: r.state });
        script.effect('copy', { state: JSON.stringify(r.state) }).catch((e: Error) => setError(e.message));
        setError(null);
        if (r.reload) void load();
      },
      (e: Error) => setError(e.message),
    );
  };
  if (!ready) return <main className="shelf" aria-busy />;
  return (
    <main className="shelf">
      {SHOWN.map(({ size, name }) => {
        const lock = size === 'rectangular' || size === 'circular';
        const { width, height } = WIDGET_SIZES[size];
        let tree: Node | null = null;
        let broken: string | null = null;
        try {
          tree = script.view(context(kept, size));
        } catch (e) {
          broken = e instanceof Error ? e.message : String(e);
        }
        const night = dark || lock;
        const root = tree && { ...tree, p: { ...tree.p, ...(tree.c.length && tree.t !== 'Ring' ? { grow: true } : {}), background: undefined, radius: undefined, ...(tree.p.padding || lock ? {} : { padding: { top: 16, bottom: 16, left: 16, right: 16 } }) } };
        return (
          <figure key={size}>
            <div className={lock ? 'lock' : 'widget'} data-size={size} style={{ width, height, color: lock ? '#fff' : one('ink', night), background: lock ? undefined : paint(tree?.p.background ?? 'paper', night), ...(size === 'circular' ? { borderRadius: 99 } : {}) }}>
              {root ? <Draw n={root as Node} dark={night} inside="column" tap={tap(size)} size={15} /> : <p className="broken">{broken}</p>}
            </div>
            <figcaption>{name}</figcaption>
          </figure>
        );
      })}
      {error && <p role="alert" className="error">{error}</p>}
    </main>
  );
}

const STYLE = `
  body { background: linear-gradient(160deg, #dfe6ee, #efe5dc 55%, #e6dfea); min-height: 100vh; }
  :root[data-theme='dark'] body { background: linear-gradient(160deg, #1d2530, #2a2320 55%, #251f2b); }
  .shelf { display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-end; gap: 28px 24px; max-width: 760px; margin: 0 auto; padding: 32px 16px; font-size: 15px; }
  figure { margin: 0; } figcaption { margin-top: 8px; text-align: center; font-size: 12px; opacity: .6; }
  .widget { display: flex; flex-direction: column; align-items: center; justify-content: center; border-radius: 24px; overflow: hidden; box-shadow: 0 8px 24px rgb(0 0 0 / .12); }
  .lock { display: flex; flex-direction: column; align-items: center; justify-content: center; border-radius: 12px; overflow: hidden; background: rgb(60 66 78); filter: grayscale(1); }
  .lock[data-size='rectangular'] { box-sizing: content-box; padding: 0 10px; }
  .broken { margin: 16px; font-size: 12px; overflow-wrap: anywhere; } .error { flex-basis: 100%; text-align: center; font-size: 13px; opacity: .8; }
  button:focus-visible { outline: 2px solid currentColor !important; outline-offset: 2px; } button:active { opacity: .6; }
  @media (max-width: 370px) { .shelf { zoom: .8; } }
`;

export function renderWidget(code: string, root: HTMLElement, dark: boolean, effect: (kind: string, payload: unknown) => Promise<unknown>): () => void {
  const script = new Script(code, effect);
  const react = createRoot(root);
  react.render(
    <>
      <style>{STYLE}</style>
      <Preview script={script} dark={dark} />
    </>,
  );
  return () => react.unmount();
}

/** Every icon a widget may name has a drawing here (widget.test.tsx). */
export const missingIcons = () => Object.keys(WIDGET_ICONS).filter((n) => n !== 'circle' && icon(n) === Lucide.Circle);
