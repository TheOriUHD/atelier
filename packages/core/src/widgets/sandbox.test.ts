import { describe, expect, it } from 'vitest';
import { defaultTemplates } from '../prompts/templates.gen.ts';
import { tryWidget, type WidgetHost } from './sandbox.ts';

const host: WidgetHost = { now: () => Date.UTC(2026, 11, 23, 12), locale: 'de-DE', timeZone: 'Europe/Vienna', fetch: async () => ({ status: 200, body: '{"temp":21.5}' }) };
const example = /## Example\n```js\n([\s\S]*?)```/.exec(defaultTemplates['strings/widget-guide']!)![1]!;

describe('trying a widget', () => {
  it('finds nothing wrong with the example of the guide', async () => {
    const trial = await tryWidget(example, host);
    expect(trial).toMatchObject({ broken: null, problems: [] });
    expect(trial.shows.medium).toContain('8 to go');
  });
  it('loads data, and writes numbers and dates as the device would', async () => {
    const trial = await tryWidget(
      `widget({ hosts: ['a.example'], async load() { return (await (await fetch('https://a.example/x')).json()); },
        view(ctx) { return VStack(Text(ctx.data ? ctx.data.temp.toLocaleString(ctx.locale) : 'wait'), Text(new Date(ctx.now).toLocaleTimeString(ctx.locale, { hour: '2-digit', minute: '2-digit' }))); } })`,
      host,
    );
    expect(trial.problems).toEqual([]);
    expect(trial.shows.small).toBe('21,5 / 13:00');
  });
  it('says what is broken, with the line', async () => {
    expect((await tryWidget('const a = 1;\nwidget({ view() { return nope } }', host)).broken).toContain('line');
    expect((await tryWidget('widget({ view: () => VStack(nope) })', host)).broken).toContain('nope');
    expect((await tryWidget('let x = 1', host)).broken).toContain('widget({');
  });
  it('stops an endless loop', async () => {
    expect((await tryWidget('widget({ view() { while (true) {} } })', host)).broken).toContain('endless loop');
  }, 30_000);
  it('reports unknown props, icons, actions and what is cut off', async () => {
    const { problems } = await tryWidget(
      `widget({ view: (ctx) => VStack({ fontSize: 3 }, Icon('sunn'), Bar({ height: 4 }), Ring(0.5, Text('ok')), Button({ do: 'go' }, Text('Go')), Text('A very long line that never fits into a small widget at all', { lines: 1, size: 20 }), Box({ height: 500 })) })`,
      host,
    );
    const all = problems.join('\n');
    expect(all).toContain('VStack has no "fontSize"');
    expect(all).toContain('no icon "sunn"');
    expect(all).toContain('Bar needs a share');
    expect(all).not.toContain('Ring');
    expect(all).toContain('no action "go"');
    expect(all).toContain('is cut off');
    expect(all).toContain('points of height');
  });
  it('has nothing to reach out with', async () => {
    const trial = await tryWidget(`widget({ view: () => Text([typeof process, typeof require, typeof XMLHttpRequest, typeof __intl].join(' ')) })`, host);
    expect(trial.shows.small).toBe('undefined undefined undefined undefined');
  });
  it('reaches nothing of the server through the formats', async () => {
    // Intl.constructor is Object: with a String in it, a pattern that never ends would run outside the sealed engine.
    const probe = (call: string) => `var kept = globalThis.__intl; widget({ view: () => { try { return Text(String(${call})) } catch (e) { return Text('refused') } } })`;
    const start = Date.now();
    for (const call of [`kept('constructor', JSON.stringify('a'.repeat(60) + '!'), '{}', '["^(a+)+$"]', 'match')`, `Intl.constructor`, `new Intl.NumberFormat('en').format.constructor('return process')()`]) {
      const { shows } = await tryWidget(probe(call), host);
      expect(shows.small).not.toMatch(/a{10}|\[object process/);
    }
    expect(Date.now() - start).toBeLessThan(5_000);
  });
  it('holds the server up for a few seconds at most', async () => {
    const start = Date.now();
    await tryWidget('widget({ load() { return 1 }, view(ctx) { if (ctx.data) return Text("x"); while (true) {} } })', host);
    expect(Date.now() - start).toBeLessThan(6_000);
  }, 30_000);
});
