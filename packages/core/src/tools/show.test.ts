import { describe, expect, it } from 'vitest';
import { imageId, Shown } from '@atelier/protocol';
import { createShowTool, type ShowDeps, type ShowInput } from './show.ts';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const wav = () => {
  const b = Buffer.alloc(44 + 8000);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 8000, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(8000, 40);
  return b;
};
const sha = 'ab12cd34'.padEnd(64, '0');
const ctx = { sessionId: 's', messageId: 'm', callId: 'c', signal: new AbortController().signal, emit: () => {} };

function setup(over: Partial<ShowDeps> = {}, kinds?: Parameters<typeof createShowTool>[1]) {
  const read: string[] = [];
  const searched: string[] = [];
  const tool = createShowTool({
    online: true,
    photos: async (q) => (searched.push(q), [1, 2, 3, 4].map((i) => ({ image: `https://i/${q}/${i}`, title: `${q} ${i}`, url: `https://www.site${i}.example/p` }))),
    keepPhoto: async (url) => (url.endsWith('/1') ? null : { blob: Buffer.from(url).toString('hex').padEnd(64, '0').slice(-64), mime: 'image/jpeg' }),
    vetted: async (t) => t,
    known: async (_s, id) => (id === imageId(sha) ? { blob: sha, mime: 'image/png' } : null),
    pagePicture: async (url) => (url === 'https://shop.example/space-one' ? { blob: sha, mime: 'image/png', title: 'Space One | Shop' } : url === 'https://shop.example/gone' ? { blob: sha, mime: 'image/png', title: 'Shop' } : null),
    read: async () => wav(),
    keep: async () => 'f'.repeat(64),
    workspace: async () => ({ root: '/w', pathSep: '/', runner: { call: async (_m: string, { path }: { path: string }) => (read.push(path), { content: (path.endsWith('.wav') ? wav() : path.endsWith('.png') ? PNG : Buffer.from('hello')).toString('base64'), truncated: false }) } }) as never,
    map: { find: async ([q]) => (q!.includes('Nowhere') ? null : { lat: 52.5, lon: 13.4, name: 'Berlin', label: 'Berlin, Germany' }) },
    weather: async () => ({ timeZone: 'Europe/Berlin', now: { temperature: 3.4, sky: 'cloudy' }, days: [{ date: '2026-12-22', min: 1, max: 4, sky: 'rain', rain: 2.4, hours: [] }] }),
    ...over,
  }, kinds);
  const run = async (input: ShowInput) => {
    const out = await tool.run(input, ctx as never);
    if (out.shown) expect(Shown.safeParse(out.shown).error).toBeUndefined();
    return { shown: out.shown, isError: out.isError, text: out.content.map((c) => (c.type === 'text' ? c.text : '')).join('') };
  };
  return { tool, run, read, searched };
}

describe('Show', () => {
  it('shows photos from the web with their pages, passing over one that can’t be had', async () => {
    const { run } = setup();
    const { shown, text } = await run({ kind: 'pictures', items: [{ name: 'Shiba Inu' }] });
    expect(shown).toMatchObject({ kind: 'pictures', rows: [{ name: 'Shiba Inu', photos: [{ site: 'site2.example' }, { site: 'site3.example' }, { site: 'site4.example' }] }] });
    expect(text).toContain('You have not seen these photos');
  });

  it('gives a product only a photo of that product, and an ordinary link', async () => {
    const { run } = setup({ photos: async () => [{ image: 'https://i/9', title: 'Sony WH-CH520', url: 'https://a.example' }] });
    const { shown, text } = await run({ kind: 'products', items: [{ name: 'Sony WH-CH720N', price: '89 €', url: 'javascript:alert(1)', facts: [{ label: 'Battery', value: '35 h' }] }, { name: 'Mine', picture: imageId(sha) }, { name: 'Space One', url: 'https://shop.example/space-one' }, { name: 'Tune 760', url: 'https://shop.example/gone' }] });
    expect(shown).toMatchObject({ items: [{ name: 'Sony WH-CH720N', price: '89 €', facts: [{ label: 'Battery', value: '35 h' }] }, { name: 'Mine', photo: { blob: sha } }, { name: 'Space One', photo: { blob: sha, site: 'shop.example' } }, { name: 'Tune 760' }] });
    expect(shown?.kind === 'products' && (shown.items[0]!.url ?? shown.items[0]!.photo)).toBeUndefined();
    expect(text).toContain('no matching photo for Sony WH-CH720N, Tune 760)');
  });

  it('reads files of the folder and none outside it', async () => {
    const { run, read } = setup();
    expect((await run({ kind: 'pictures', compare: true, items: [{ name: 'Before', picture: 'a.png' }, { name: 'After', picture: '/w/shots/b.png' }] })).shown).toMatchObject({ compare: true });
    expect(read).toEqual(['/w/a.png', '/w/shots/b.png']);
    for (const picture of ['../secret.png', '/etc/x.png', '/w2/a.png', '.']) expect((await run({ kind: 'pictures', items: [{ name: 'x', picture }] })).text).toContain('outside the folder');
    expect(read).toHaveLength(2);
    expect((await run({ kind: 'pictures', items: [{ name: 'x', picture: 'notes.txt' }] })).text).toContain("isn't a picture");
    expect((await run({ kind: 'pictures', items: [{ name: 'x', picture: 'img_ffffffff' }] })).isError).toBe(true);
  });

  it('puts sounds side by side, blind without saying which is which', async () => {
    const { run } = setup();
    const { shown, text } = await run({ kind: 'sounds', blind: true, items: [{ name: 'MP3', sound: 'a.wav' }, { name: 'WAV', sound: 'b.wav' }] });
    expect(shown).toMatchObject({ kind: 'sounds', blind: true, items: [{ name: 'MP3', seconds: 1 }, { name: 'WAV' }] });
    expect(text).toContain('don’t give it away');
    expect((await run({ kind: 'sounds', items: [{ name: 'x', sound: 'notes.txt' }] })).isError).toBe(true);
  });

  it('checks a quiz and a timer', async () => {
    expect((await setup().run({ kind: 'places', items: Array.from({ length: 13 }, (_, i) => ({ name: `P${i}` })) })).text).toContain('at most 12');
    const { run } = setup();
    expect((await run({ kind: 'quiz', items: [{ name: 'Q?', options: ['a', 'b'], answer: 2 }] })).text).toContain('from 0 to 1');
    expect((await run({ kind: 'quiz', items: [{ name: 'Q?', options: ['a', 'b'], answer: 0, why: 'So.' }] })).shown).toEqual({ kind: 'quiz', questions: [{ question: 'Q?', options: ['a', 'b'], answer: 0, why: 'So.' }] });
    expect((await run({ kind: 'timer', items: [{ name: 'Tea', seconds: 180 }] })).text).toContain('3:00 in all');
    expect((await run({ kind: 'timer', items: [{ name: 'Tea' }] })).isError).toBe(true);
  });

  it('puts places on the map and says which it didn’t find, and tells the forecast in numbers', async () => {
    const { run } = setup();
    const { shown, text } = await run({ kind: 'places', place: 'Berlin', items: [{ name: 'Cocolo', address: 'Gipsstraße 3' }, { name: 'Nowhere' }] });
    expect(shown).toMatchObject({ items: [{ name: 'Cocolo', address: 'Gipsstraße 3', lat: 52.5 }] });
    expect(text).toContain('not on the map: Nowhere');
    const weather = await run({ kind: 'weather', place: 'Berlin' });
    expect(weather.shown).toMatchObject({ kind: 'weather', place: 'Berlin, Germany' });
    expect(weather.text).toContain('rain, 1°C to 4°C, 2.4 mm');
  });

  it('offers nothing from the web when that is off, and only its kinds in Code', async () => {
    const off = setup({ online: false });
    expect((off.tool.inputSchema as { properties: { kind: { enum: string[] } } }).properties.kind.enum).toEqual(['pictures', 'sounds', 'quiz', 'timer']);
    expect((await off.run({ kind: 'weather', place: 'Berlin' })).isError).toBe(true);
    expect((await off.run({ kind: 'pictures', items: [{ name: 'Shiba' }] })).isError).toBe(true);
    expect(off.searched).toEqual([]);
    const code = setup({}, ['pictures', 'sounds']);
    expect((await code.run({ kind: 'quiz', items: [] })).text).toContain('It knows pictures, sounds');
  });
});
