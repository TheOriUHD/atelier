import { describe, expect, it } from 'vitest';
import { bingImages, makersPage, opensWithIt, soldAlone, parseBingImages, parseCommonsPhotos, parseOpenverse, parseWikipedia, showsNamed, wikipediaPhoto } from './photos.ts';
import { MapService } from './places.ts';
import { parseForecast, skyOf } from './weather.ts';

const signal = new AbortController().signal;
const attr = (o: unknown) => JSON.stringify(o).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const bing = (...rows: object[]) => `<div>${rows.map((r) => `<a class="iusc" m="${attr(r)}"></a>`).join('')}</div>`;

describe('photos', () => {
  it('reads Bing, Openverse and Commons, and leaves out what is no web address', () => {
    expect(parseBingImages(bing({ turl: 'https://t/1', purl: 'https://shop.example/x', t: '\uE000Sony\uE001 WH &amp; more' }, { turl: 'data:x', purl: 'https://a.b' })).hits).toEqual([{ image: 'https://t/1', url: 'https://shop.example/x', title: 'Sony WH & more' }]);
    expect(parseOpenverse(JSON.stringify({ results: [{ title: 'Dog', url: 'https://i/1.jpg', foreign_landing_url: 'https://f/1' }, { title: 'x' }] }))).toHaveLength(1);
    expect(parseCommonsPhotos(JSON.stringify({ query: { pages: [{ title: 'File:B.jpg', index: 2, imageinfo: [{ thumburl: 'https://i/b', descriptionurl: 'https://c/b', mime: 'image/jpeg' }] }, { title: 'File:A.jpg', index: 1, imageinfo: [{ thumburl: 'https://i/a', descriptionurl: 'https://c/a', mime: 'image/jpeg' }] }] } })).map((h) => h.title)).toEqual(['A', 'B']);
  });

  it('takes nothing from a page of pictures for another query', async () => {
    const answer = (...titles: string[]) => (async () => new Response(bing(...titles.map((t, i) => ({ turl: `https://t/${i}`, purl: `https://p/${i}`, t }))))) as unknown as typeof fetch;
    expect(await bingImages.search('French Bulldog', answer('Xcaret Mexico Park Map', 'Xcaret tips'), signal)).toEqual({ outcome: 'empty' });
    expect(await bingImages.search('French Bulldog', answer('French Bulldog puppies', 'A bulldog', 'Wallpaper'), signal)).toMatchObject({ outcome: 'ok', hits: [{ title: 'French Bulldog puppies' }, { title: 'A bulldog' }] });
  });

  it('matches a product by its model number', () => {
    expect(showsNamed('Sony WH-CH720N', 'Sony WHCH720N Noise Canceling')).toBe(true);
    expect(showsNamed('Sony WH-CH720N', 'Sony WH-CH520 on-ear')).toBe(false);
    expect(showsNamed('Soundcore Space One', 'soundcore Space One, Upgraded')).toBe(true);
    expect(showsNamed('Soundcore Space One', 'JBL Tune')).toBe(false);
    // A sibling model shares the maker and most words.
    expect(showsNamed('Logitech MX Master 3S', 'Logitech MX Keys Mini Keyboard + MX Anywhere 3S')).toBe(false);
    expect(showsNamed('Logitech MX Master 3S', 'MX Master 3S Wireless Mouse')).toBe(true);
    expect(showsNamed('Bose QuietComfort Ultra', 'Bose QuietComfort 45')).toBe(false);
    expect(soldAlone('Logitech MX Anywhere 3S', 'Logitech MX Keys Mini Keyboard + MX Anywhere 3S Wireless')).toBe(false);
    expect(soldAlone('Logitech MX Master 4', 'MX Master 4 Special Edition')).toBe(false);
    expect(soldAlone('iPhone 17', 'Hülle für iPhone 17')).toBe(false);
    expect(soldAlone('Logitech MX Anywhere 3S', 'MX Anywhere 3S, kompakte Maus')).toBe(true);
    expect(['https://www.logitech.com/x', 'https://de.logitech.com/x', 'https://amazon.com/logitech'].map((u) => makersPage('Logitech MX Master 4', u))).toEqual([true, true, false]);
    expect(makersPage('Bambu Lab A1 mini', 'https://eu.store.bambulab.com/products/a1-mini')).toBe(true);
    expect(makersPage('Bambu Lab A1 mini', 'https://bambubar.app/a1-mini')).toBe(false);
    expect(['https://www.youtube.com/watch?v=x', 'https://www.logitech.com/x', 'https://github.com/a/MxMaster3sLinux', 'https://de.hub.sync.logitech.com/mx-master-3s', 'https://support.logi.com/x', 'https://3dplotter.app/flashforge', 'https://www.github-shop.example/x'].map(opensWithIt)).toEqual([false, true, false, false, false, false, true]);
  });
});

describe('the map', () => {
  it('asks once for a place it knows, tries the next wording, and tells an unknown one', async () => {
    const asked: string[] = [];
    let now = 0;
    const map = new MapService((async (url: string) => {
      const q = new URL(url).searchParams.get('q')!;
      asked.push(q);
      return Response.json(q === 'Gipsstraße 3, Berlin' ? [{ lat: '52.5', lon: '13.4', name: '', display_name: '3, Gipsstraße, Berlin' }] : []);
    }) as unknown as typeof fetch, { now: () => now, random: () => 0, sleep: async (ms: number) => void (now += ms) } as never);
    const found = await map.find(['Cocolo, Gipsstraße 3, Berlin', 'Gipsstraße 3, Berlin'], signal);
    expect(found).toMatchObject({ lat: 52.5, lon: 13.4 });
    await map.find(['gipsstraße 3, berlin'], signal);
    expect(await map.find(['Nowhere'], signal)).toBeNull();
    expect(asked).toEqual(['Cocolo, Gipsstraße 3, Berlin', 'Gipsstraße 3, Berlin', 'Nowhere']);
  });

  it('keeps a map square, passes on only PNGs, and asks again after a failure', async () => {
    let calls = 0;
    const bodies = [new Uint8Array([60, 104]), new Uint8Array([0x89, 0x50, 1])];
    const map = new MapService((async () => new Response(bodies[Math.min(calls++, 1)])) as unknown as typeof fetch);
    await expect(map.tile(3, 1, 1)).rejects.toThrow('no picture');
    expect(await map.tile(3, 1, 1)).toBe('iVAB');
    await map.tile(3, 1, 1);
    expect(calls).toBe(2);
    await expect(map.tile(1, 2, 0)).rejects.toThrow('no such map square');
  });
});

describe('the forecast', () => {
  const hour = (time: string, temperature: number, symbol_code: string, rain = 0) => ({ time, data: { instant: { details: { air_temperature: temperature, wind_speed: 2 } }, next_1_hours: { summary: { symbol_code }, details: { precipitation_amount: rain } } } });
  const day = (date: string, sky: (h: number) => [string, number]) => Array.from({ length: 24 }, (_, h) => hour(`${date}T${String(h).padStart(2, '0')}:00:00Z`, h, ...sky(h)));

  it('groups hours by the place’s own days, and calls a day with real rain rainy', () => {
    const body = JSON.stringify({ properties: { timeseries: [...day('2026-12-22', () => ['clearsky_day', 0]), ...day('2026-12-23', (h) => (h === 14 ? ['rain', 6] : ['fair_day', 0])), hour('2026-12-24T00:00:00Z', 1, 'cloudy')] } });
    const utc = parseForecast(body, 'UTC')!;
    expect(utc.days.map((d) => [d.date, d.min, d.max, d.sky, d.rain])).toEqual([['2026-12-22', 0, 23, 'clear', 0], ['2026-12-23', 0, 23, 'rain', 6]]);
    expect(utc.now).toEqual({ temperature: 0, sky: 'clear', wind: 2 });
    expect(parseForecast(body, 'Asia/Tokyo')!.days[0]!.hours[0]!.time).toBe('09:00');
    expect(parseForecast('{}', 'UTC')).toBeNull();
  });

  it('puts MET’s symbols into the card’s words', () => {
    expect(['clearsky_night', 'fair_day', 'heavyrainshowersandthunder_day', 'lightsnow', 'lightrainshowers_day', 'fog', 'cloudy'].map(skyOf)).toEqual(['clear', 'partly', 'thunder', 'snow', 'showers', 'fog', 'cloudy']);
  });
});

describe('Wikipedia', () => {
  it('gives the picture of the article about the thing, asked for by its name alone, and none for a list of meanings', async () => {
    let asked = '';
    const page = { title: 'Whippet', fullurl: 'https://en.wikipedia.org/wiki/Whippet', thumbnail: { source: 'https://u/w.jpg' } };
    const answer = (async (url: string) => ((asked = new URL(url).searchParams.get('titles')!), Response.json({ query: { pages: [page] } }))) as unknown as typeof fetch;
    expect(await wikipediaPhoto.search('Whippet photo', answer, signal)).toMatchObject({ outcome: 'ok', hits: [{ title: 'Whippet', image: 'https://u/w.jpg' }] });
    expect(asked).toBe('Whippet');
    expect(parseWikipedia(JSON.stringify({ query: { pages: [{ ...page, pageprops: { disambiguation: '' } }, { title: 'x', missing: true }] } }))).toEqual([]);
  });
});
