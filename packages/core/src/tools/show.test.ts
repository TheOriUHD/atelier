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
    pages: async () => [],
    known: async (_s, id) => (id === imageId(sha) ? { blob: sha, mime: 'image/png' } : null),
    pagePicture: async (url) => (url === 'https://shop.example/space-one' ? { blob: sha, mime: 'image/png', title: 'Space One | Shop' } : url === 'https://shop.example/gone' ? { blob: sha, mime: 'image/png', title: 'Shop' } : null),
    read: async () => wav(),
    keep: async () => 'f'.repeat(64),
    workspace: async () => ({ root: '/w', pathSep: '/', runner: { call: async (_m: string, { path }: { path: string }) => (read.push(path), { content: (path.endsWith('.wav') ? wav() : path.endsWith('.png') ? PNG : Buffer.from('hello')).toString('base64'), truncated: false }) } }) as never,
    map: { find: async ([q]) => (q!.includes('Nowhere') ? null : { lat: 52.5, lon: 13.4, name: 'Berlin', label: 'Berlin, Germany' }) },
    weather: async () => ({ timeZone: 'Europe/Berlin', now: { temperature: 3.4, sky: 'cloudy' }, days: [{ date: '2026-12-22', min: 1, max: 4, sky: 'rain', rain: 2.4, hours: [] }] }),
    video: async (url) => (url.includes('gone') ? null : { url: 'https://www.youtube.com/watch?v=rfscVS0vtbw', title: 'Learn Python', channel: 'freeCodeCamp', image: 'https://i/2', chapters: [{ at: 0, name: 'Introduction' }, { at: 320, name: 'While Loops' }, { at: 900, name: 'Dictionaries' }] }),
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

  it('shows a certain model in pictures only by photos that name it; a number that is a label asks for nothing', async () => {
    const hits = [{ image: 'https://i/9', title: 'Logitech G502 X gaming mouse', url: 'https://a.example' }, { image: 'https://i/8', title: 'Logitech MX Master 4 Graphite', url: 'https://b.example' }];
    const { run } = setup({ photos: async () => hits });
    expect((await run({ kind: 'pictures', items: [{ name: 'Logitech MX Master 4', search: 'Logitech MX Master 4 mouse' }] })).shown).toMatchObject({ rows: [{ photos: [{ site: 'b.example' }] }] });
    expect((await run({ kind: 'pictures', items: [{ name: 'Option 2', search: 'gaming mouse' }] })).shown).toMatchObject({ rows: [{ photos: [{ site: 'a.example' }, { site: 'b.example' }] }] });
  });

  it('gives a product only a photo of that product, and an ordinary link', async () => {
    const { run } = setup({ photos: async () => [{ image: 'https://i/9', title: 'Sony WH-CH520', url: 'https://a.example' }] });
    const { shown, text } = await run({ kind: 'products', items: [{ name: 'Sony WH-CH720N', price: '89 €', url: 'javascript:alert(1)', facts: [{ label: 'Battery', value: '35 h' }] }, { name: 'Mine', picture: imageId(sha) }, { name: 'Space One', url: 'https://shop.example/space-one' }, { name: 'Tune 760', url: 'https://shop.example/gone' }] });
    expect(shown).toMatchObject({ items: [{ name: 'Sony WH-CH720N', price: '89 €', facts: [{ label: 'Battery', value: '35 h' }] }, { name: 'Mine', photo: { blob: sha } }, { name: 'Space One', photo: { blob: sha, site: 'shop.example' } }, { name: 'Tune 760' }] });
    expect(shown?.kind === 'products' && (shown.items[0]!.url ?? shown.items[0]!.photo)).toBeUndefined();
    expect(text).toContain('no matching photo for Sony WH-CH720N, Tune 760)');
  });

  it('takes a product’s photo from its own page when image search has none, never from a comparison', async () => {
    const read: string[] = [];
    const { run } = setup({
      photos: async () => { throw new Error('refused'); },
      pages: async () => [{ url: 'https://a.example/vs', title: 'Sony WH-CH720N vs Bose QC45' }, { url: 'https://b.example/other', title: 'Sony WH-CH520' }, { url: 'https://sony.example/ch720n', title: 'WH-CH720N headphones | Sony' }],
      pagePicture: async (url) => (read.push(url), url.endsWith('/') ? null : { blob: sha, mime: 'image/png', title: 'Sony WH-CH720N' }),
    });
    expect((await run({ kind: 'products', items: [{ name: 'Sony WH-CH720N' }] })).shown).toMatchObject({ items: [{ photo: { blob: sha, site: 'sony.example' } }] });
    expect(read).toEqual(['https://sony.example/ch720n', 'https://sony.example/']);
  });

  it('searches once more in other words when no page had a photo', async () => {
    const asked: string[] = [];
    const { run } = setup({
      photos: async () => [],
      pages: async (q) => (asked.push(q), asked.length === 1 ? [{ url: 'https://wall.example/q9', title: 'Acme Q9' }] : [{ url: 'https://wall.example/q9', title: 'Acme Q9' }, { url: 'https://acme.example/q9', title: 'Acme Q9' }]),
      // The first site gives its logo everywhere.
      pagePicture: async (url) => (url.includes('wall') ? { blob: 'b'.repeat(64), mime: 'image/png', title: 'Acme Q9' } : url.endsWith('/') ? null : { blob: sha, mime: 'image/png', title: 'Acme Q9' }),
    });
    expect((await run({ kind: 'products', items: [{ name: 'Acme Q9' }] })).shown).toMatchObject({ items: [{ photo: { site: 'acme.example' } }] });
    expect(asked).toHaveLength(2);
  });

  it('knows the maker’s page by the search words when the name leaves the maker out', async () => {
    const { run } = setup({
      photos: async () => [],
      pages: async () => [{ url: 'https://shop.example/mx', title: 'Logitech MX Master 4' }, { url: 'https://www.logitech.example/mx', title: 'MX Master 4 | Logitech' }],
      pagePicture: async (url) => (url.endsWith('/') ? null : { blob: sha, mime: 'image/png', title: 'MX Master 4' }),
    });
    expect((await run({ kind: 'pictures', items: [{ name: 'MX Master 4', search: 'Logitech MX Master 4 graphite' }] })).shown).toMatchObject({ rows: [{ photos: [{ site: 'logitech.example' }] }] });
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
    expect((off.tool.inputSchema as { properties: { kind: { enum: string[] } } }).properties.kind.enum).toEqual(['pictures', 'sounds', 'quiz', 'timer', 'markup', 'recipe', 'listen']);
    expect((await off.run({ kind: 'weather', place: 'Berlin' })).isError).toBe(true);
    expect((await off.run({ kind: 'pictures', items: [{ name: 'Shiba' }] })).isError).toBe(true);
    expect(off.searched).toEqual([]);
    const code = setup({}, ['pictures', 'sounds']);
    expect((await code.run({ kind: 'quiz', items: [] })).text).toContain('It knows pictures, sounds');
  });

  it('marks a picture it has, in percent, and nothing it hasn’t', async () => {
    const { run } = setup();
    const { shown } = await run({ kind: 'markup', picture: 'screen.png', items: [{ name: 'Press this', at: [40, 120], shape: 'arrow' }, { name: 'Leave', at: [10, 20], size: [30, 8], shape: 'box' }] });
    expect(shown).toMatchObject({ kind: 'markup', photo: { mime: 'image/png' }, marks: [{ shape: 'arrow', x: 40, y: 100, label: 'Press this' }, { shape: 'box', w: 30, h: 8 }] });
    expect((await run({ kind: 'markup', items: [{ name: 'x', at: [1, 1] }] })).text).toContain('needs `picture`');
    expect((await run({ kind: 'markup', picture: 'screen.png', items: [{ name: 'x' }] })).text).toContain('`at`');
  });

  it('lays a trip out by day with that day’s weather, and says what the map lacks', async () => {
    const { run } = setup();
    const { shown, text } = await run({ kind: 'trip', date: '2026-12-22', items: [{ name: 'Museum', day: 1, time: '10:00' }, { name: 'Nowhere', day: 1 }, { name: 'Park', day: 2, time: 'noon' }] });
    expect(shown).toMatchObject({ kind: 'trip', days: [{ date: '2026-12-22', weather: { sky: 'rain' }, stops: [{ name: 'Museum', time: '10:00' }] }, { date: '2026-12-23', stops: [{ name: 'Park' }] }] });
    expect(text).toContain('not on the map: Nowhere');
    expect((await run({ kind: 'trip', date: 'Friday', items: [{ name: 'Park' }] })).text).toContain('YYYY-MM-DD');
  });

  it('opens a video at the chapter that fits, or where it was told to', async () => {
    const { run } = setup();
    const url = 'https://youtu.be/rfscVS0vtbw';
    const { shown, text } = await run({ kind: 'video', items: [{ name: 'How loops work', url }, { name: 'x', url, seconds: 1000 }] });
    expect(shown).toMatchObject({ items: [{ name: 'Learn Python', start: 320, chapter: 'While Loops', channel: 'freeCodeCamp' }, { start: 1000, chapter: 'Dictionaries' }] });
    expect(text).toContain('from 5:20 (“While Loops”)');
    expect((await run({ kind: 'video', items: [{ name: 'x', url: 'https://video.example/1' }] })).text).toContain('YouTube');
  });

  it('checks a recipe and something to listen to', async () => {
    const { run } = setup();
    expect((await run({ kind: 'recipe', servings: 4, items: [{ name: 'Rice', amount: 300, unit: 'g' }, { name: 'Salt' }], steps: [{ text: 'Boil the rice.', seconds: 600 }] })).shown).toMatchObject({ servings: 4, ingredients: [{ amount: 300, unit: 'g' }, { name: 'Salt' }], steps: [{ seconds: 600 }] });
    expect((await run({ kind: 'recipe', items: [{ name: 'Rice' }], steps: [{ text: 'Boil.' }] })).text).toContain('servings');
    expect((await run({ kind: 'listen', items: [{ name: 'Start', text: 'Once upon a time.' }] })).shown).toMatchObject({ chapters: [{ name: 'Start' }] });
    expect((await run({ kind: 'listen', items: [{ name: 'Start' }] })).isError).toBe(true);
  });
});
