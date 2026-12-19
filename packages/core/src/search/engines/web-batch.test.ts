import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Fetcher, SearchRequest } from '../types.ts';
import { baidu, parseBaidu } from './baidu.ts';
import { dogpile, parseDogpile } from './dogpile.ts';
import { mojeek, parseMojeek } from './mojeek.ts';
import { mwmbl, parseMwmbl } from './mwmbl.ts';
import { naver, parseNaver } from './naver.ts';
import { parsePrivacyWall, privacyWall } from './privacywall.ts';
import { parseQwant, qwant } from './qwant.ts';
import { parseSearchMySite, searchMySite } from './searchmysite.ts';
import { parseSeznam, seznam } from './seznam.ts';
import { parse360, so360 } from './so360.ts';
import { parseSogou, sogou } from './sogou.ts';
import { parseStartpage, startpage, startpageSc } from './startpage.ts';
import { mergeCookies, setCookies } from './web-shared.ts';
import { parseWiby } from './wiby.ts';
import { parseYahoo, yahoo, yahooTarget } from './yahoo.ts';
import { parseYandex, yandex } from './yandex.ts';
import { parseTiger, tiger } from './tiger.ts';
import { parseSwisscows, swisscows } from './swisscows.ts';
import { parseYep, yep } from './yep.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', '__fixtures__', name), 'utf8');
const signal = new AbortController().signal;
const req = (query: string, extra: Partial<SearchRequest> = {}): SearchRequest => ({ query, allowed: [], blocked: [], ...extra });

/** A fetch that answers from a list, in order, and records what was asked. */
function answers(...list: { status?: number; body?: string; headers?: Record<string, string> }[]) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetch: Fetcher = async (url, init) => {
    seen.push({ url, init });
    const next = list[Math.min(seen.length - 1, list.length - 1)]!;
    return new Response(next.body ?? '', { status: next.status ?? 200, headers: next.headers ?? {} });
  };
  return { fetch, seen };
}
const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name);

describe('general web engines read their pages (live captures)', () => {
  it('Yandex', () => {
    const { results } = parseYandex(fixture('yandex.html'));
    expect(results).toHaveLength(4);
    expect(results[0]).toEqual({ title: 'Tokio - An asynchronous Rust runtime', url: 'https://tokio.rs/', snippet: expect.stringContaining('reliable asynchronous') });
  });

  it('Naver', () => {
    const { results } = parseNaver(fixture('naver.html'));
    expect(results).toHaveLength(4);
    expect(results[0]).toMatchObject({ title: 'Tokio - An asynchronous Rust runtime', url: 'https://tokio.rs/' });
    expect(results.every((r) => !r.url.includes('keep.naver.com'))).toBe(true);
  });

  it('Seznam', () => {
    const { results } = parseSeznam(fixture('seznam.html'));
    expect(results).toHaveLength(5);
    expect(results[1]).toMatchObject({ title: 'Tokio - An asynchronous Rust runtime', url: 'https://tokio.rs/', snippet: expect.stringContaining('runtime') });
  });

  it('360 Search takes the page behind its redirect link', () => {
    const { results } = parse360(fixture('360search.html'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ url: 'https://blog.csdn.net/qq_63401240/article/details/147316628', title: expect.stringContaining('tokio') });
    expect(results.every((r) => !r.url.includes('so.com/link') && !r.redirect)).toBe(true);
  });

  it('search.my.site', () => {
    const { results } = parseSearchMySite(fixture('searchmysite.html'));
    expect(results).toHaveLength(4);
    expect(results[0]).toEqual({ title: '#async', url: 'https://fasterthanli.me/tags/async', snippet: expect.stringContaining('async Rust') });
  });

  it('Mwmbl joins its title and extract pieces', () => {
    const { results } = parseMwmbl(fixture('mwmbl.json'));
    expect(results).toHaveLength(4);
    expect(results[0]).toEqual({ title: 'Tokio - An asynchronous Rust runtime', url: 'https://tokio.rs/', snippet: expect.stringMatching(/^Tokio is a runtime/) });
  });

  it('Wiby', () => {
    const { results } = parseWiby(fixture('wiby.json'));
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ url: 'https://ryhl.io/blog/async-what-is-blocking/', title: 'Async: What is blocking? – Alice Ryhl' });
  });
});

describe('general web engines read their pages (unverified: hand-built, the engine refused live requests)', () => {
  it('Mojeek', () => {
    const { results } = parseMojeek(fixture('mojeek.html'));
    expect(results.map((r) => r.url)).toEqual(['https://tokio.rs/', 'https://github.com/tokio-rs/tokio', 'https://docs.rs/tokio/latest/tokio/']);
    expect(results[0]!.snippet).toContain('runtime');
  });

  it('Startpage keeps web results and drops ads', () => {
    const { results } = parseStartpage(fixture('startpage.html'));
    expect(results.map((r) => r.url)).toEqual(['https://tokio.rs/', 'https://github.com/tokio-rs/tokio', 'https://docs.rs/tokio/latest/tokio/']);
    expect(results[0]!.title).toBe('Tokio - An asynchronous Rust runtime');
    expect(results[1]!.snippet).toContain('& more');
  });

  it('Qwant keeps web rows and drops ads', () => {
    const { results } = parseQwant(fixture('qwant.json'));
    expect(results.map((r) => r.url)).toEqual(['https://tokio.rs/', 'https://github.com/tokio-rs/tokio', 'https://docs.rs/tokio/latest/tokio/']);
    expect(results[1]!.snippet).toContain('& more');
  });

  it("Yahoo unwraps its redirect links", () => {
    const { results } = parseYahoo(fixture('yahoo.html'));
    expect(results.map((r) => r.url)).toEqual(['https://tokio.rs/', 'https://github.com/tokio-rs/tokio', 'https://docs.rs/tokio/latest/tokio/']);
    expect(results[0]).toMatchObject({ title: 'Tokio - An asynchronous Rust runtime', snippet: expect.stringContaining('runtime') });
    expect(yahooTarget('https://r.search.yahoo.com/_ylt=A/RU=https%3a%2f%2fa.com%2fx/RK=2/RS=z-')).toBe('https://a.com/x');
  });

  it('Yep strips markup from snippets', () => {
    const { results } = parseYep(fixture('yep.json'));
    expect(results).toHaveLength(3);
    expect(results[0]!.snippet).toBe('Tokio is a runtime for writing reliable asynchronous applications with Rust.');
  });

  it('Baidu', () => {
    const { results } = parseBaidu(fixture('baidu.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ url: 'https://tokio.rs/', published: expect.stringMatching(/^2025-12-/) });
    expect(results[1]!.title).toBe('tokio-rs/tokio & friends');
  });

  it('Sogou reads the page behind /link?url= and skips special boxes', () => {
    const { results } = parseSogou(fixture('sogou.html'));
    expect(results.map((r) => r.url)).toEqual(['https://tokio.rs/', 'https://github.com/tokio-rs/tokio']);
    expect(results[0]!.snippet).toContain('runtime');
  });

  it('Dogpile', () => {
    const { results } = parseDogpile(fixture('dogpile.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'Tokio - An asynchronous Rust runtime', url: 'https://tokio.rs/' });
  });

  it('PrivacyWall', () => {
    const { results } = parsePrivacyWall(fixture('privacywall.html'));
    expect(results.map((r) => r.url)).toEqual(['https://tokio.rs/', 'https://github.com/tokio-rs/tokio', 'https://docs.rs/tokio/latest/tokio/']);
  });
});

describe('Swiss web engines (synthetic results)', () => {
  const result = { title: 'Tokio', url: 'https://tokio.rs/', snippet: 'An async runtime' };

  it('reads Tiger rows and recognises both the redirect and the final check page', async () => {
    expect(parseTiger(fixture('tiger.html')).results).toEqual([result]);
    expect(parseTiger('<html><body><input name="txtM"></body></html>').blocked).toBeTruthy();
    const { fetch, seen } = answers({ status: 302, headers: { location: '/checkCode.aspx' } });
    expect(await tiger().search(req('rust async'), fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(seen.map((r) => r.url)).toEqual(['https://tiger.ch/Websuche?w=rust+async&page=1']);
  });

  it('reads plain and wrapped Swisscows results and pauses on payment required', async () => {
    const body = fixture('swisscows.json');
    expect(parseSwisscows(body).results).toEqual([result]);
    expect(parseSwisscows(JSON.stringify({ payload: `a.${Buffer.from(body).toString('base64url')}.b` })).results).toEqual([result]);
    const { fetch, seen } = answers({ status: 402 });
    expect(await swisscows().search(req('rust async', { freshness: 'week' }), fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(seen).toHaveLength(1);
    expect(Object.fromEntries(new URL(seen[0]!.url).searchParams)).toMatchObject({ query: 'rust async', freshness: 'Week' });
  });
});

describe('general web engines recognise blocks', () => {
  it.each([
    [mojeek(), 'mojeek-captcha.html'],
    [startpage(), 'startpage-anubis.html'],
    [yep(), 'yep-cloudflare.html'],
    [privacyWall(), 'privacywall-check.html'],
  ] as const)('stops after the first challenge from $0.name', async (engine, file) => {
    const { fetch, seen } = answers({ body: fixture(file) });
    expect(await engine.search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(seen).toHaveLength(1);
  });

  it('pauses Startpage after a search redirect', async () => {
    const { fetch } = answers({ body: '<form id="search"><input name="sc" value="test"></form>' }, { status: 302 });
    expect(await startpage().search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'blocked', reason: expect.stringContaining('302') });
  });

  it('pages captured live: Mojeek proof-of-work, Startpage Anubis, Yep Cloudflare, PrivacyWall check, Qwant refusal', () => {
    expect(parseMojeek(fixture('mojeek-captcha.html'))).toMatchObject({ results: [], blocked: expect.stringContaining('captcha') });
    expect(parseStartpage(fixture('startpage-anubis.html'))).toMatchObject({ results: [], blocked: expect.any(String) });
    expect(startpageSc(fixture('startpage-anubis.html'))).toEqual({ blocked: expect.any(String) });
    expect(parseYep(fixture('yep-cloudflare.html'))).toMatchObject({ results: [], blocked: expect.any(String) });
    expect(parsePrivacyWall(fixture('privacywall-check.html'))).toMatchObject({ results: [], blocked: expect.any(String) });
    expect(parseQwant(fixture('qwant-refused.json'))).toMatchObject({ results: [], blocked: expect.stringContaining('error 50') });
  });

  it('hand-built pages: Baidu anti-spider flag, Sogou antispider page', () => {
    expect(parseBaidu(fixture('baidu-refused.json'))).toMatchObject({ results: [], blocked: expect.stringContaining('Forbid spider') });
    expect(parseSogou(fixture('sogou-antispider.html'))).toMatchObject({ results: [], blocked: expect.any(String) });
  });

  it('a Qwant refusal with HTTP 403 is a block', async () => {
    const { fetch } = answers({ status: 403, body: fixture('qwant-refused.json') });
    expect(await qwant().search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'blocked', reason: expect.stringContaining('error 50') });
  });

  it('Baidu and Sogou redirects to their captcha are blocks', async () => {
    const b = answers({ status: 302, headers: { location: 'https://wappass.baidu.com/static/captcha/tuxing.html?x=1' } });
    expect(await baidu().search(req('tokio'), b.fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(b.seen[0]!.init.redirect).toBe('manual');
    const s = answers({ status: 302, headers: { location: 'https://www.sogou.com/antispider/?from=%2Fweb' } });
    expect(await sogou().search(req('tokio'), s.fetch, signal)).toMatchObject({ outcome: 'blocked' });
  });

  it('Yandex marks a captcha with a header', async () => {
    const { fetch } = answers({ body: '<html><body></body></html>', headers: { 'x-yandex-captcha': 'captcha' } });
    expect(await yandex().search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'blocked' });
  });

  it('Seznam sends a refused request on to /verify', async () => {
    const { fetch } = answers({ status: 302, headers: { location: 'https://search.seznam.cz/verify?url=x' } });
    expect(await seznam().search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'blocked' });
  });

  it("Yahoo's HTTP 500 with a fresh YBV cookie is a refusal", async () => {
    const { fetch } = answers({ status: 500, headers: { 'set-cookie': 'YBV=v0.1.123.abc; Domain=search.yahoo.com; Path=/' } });
    expect(await yahoo().search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'blocked' });
  });

  it('a Startpage challenge drops the form value so the next search fetches a new one', async () => {
    const home = '<form id="search"><input name="sc" value="abc123"></form>';
    const { fetch, seen } = answers({ body: home }, { body: fixture('startpage-anubis.html') }, { body: home }, { body: fixture('startpage.html') });
    const engine = startpage();
    expect(await engine.search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(await engine.search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'ok' });
    expect(seen.map((s) => new URL(s.url).pathname)).toEqual(['/', '/sp/search', '/', '/sp/search']);
    expect(String(seen[1]!.init.body)).toContain('sc=abc123');
    expect(header(seen[1]!.init, 'cookie')).toMatch(/^preferences=date_timeEEEworld/);
  });
});

describe('general web engines build their requests', () => {
  it('sends freshness and domain filters where the engine reads them', async () => {
    const y = answers({ body: fixture('yandex.html') });
    await yandex().search(req('tokio', { freshness: 'week', allowed: ['docs.rs'] }), y.fetch, signal);
    const yu = new URL(y.seen[0]!.url);
    expect(yu.searchParams.get('text')).toBe('tokio site:docs.rs');
    expect(yu.searchParams.get('within')).toBe('777');

    const n = answers({ body: fixture('naver.html') });
    await naver().search(req('tokio', { freshness: 'day' }), n.fetch, signal);
    expect(new URL(n.seen[0]!.url).searchParams.get('nso')).toBe('p:1d');

    const m = answers({ body: fixture('mojeek.html') });
    await mojeek().search(req('tokio', { freshness: 'year', blocked: ['spam.io'] }), m.fetch, signal);
    const mu = new URL(m.seen[0]!.url);
    expect(mu.searchParams.get('q')).toBe('tokio -site:spam.io');
    expect(mu.searchParams.get('since')).toMatch(/^\d{8}$/);

    const s = answers({ body: fixture('searchmysite.html') });
    await searchMySite().search(req('rust async', { allowed: ['https://fasterthanli.me/'] }), s.fetch, signal);
    expect(new URL(s.seen[0]!.url).searchParams.get('domain')).toBe('fasterthanli.me');

    const w = answers({ body: fixture('mwmbl.json') });
    expect(await mwmbl().search(req('tokio async runtime', { allowed: ['x.com'] }), w.fetch, signal)).toMatchObject({ outcome: 'ok' });
    expect(new URL(w.seen[0]!.url).searchParams.get('s')).toBe('tokio async runtime');
  });

  it('360 Search follows its cookie redirect once, with the cookie', async () => {
    const { fetch, seen } = answers({ status: 302, headers: { location: '/s?pn=1&q=tokio', 'set-cookie': 'WZWS4=abc;expires=Fri, 11-Dec-26 21:48:39 GMT; path=/' } }, { body: fixture('360search.html') });
    expect(await so360().search(req('tokio', { freshness: 'month' }), fetch, signal)).toMatchObject({ outcome: 'ok' });
    expect(seen).toHaveLength(2);
    expect(new URL(seen[0]!.url).searchParams.get('adv_t')).toBe('m');
    expect(header(seen[1]!.init, 'cookie')).toBe('WZWS4=abc');
  });

  it('Dogpile fetches a token once and sends it with the search', async () => {
    const { fetch, seen } = answers({ body: '{"token":"t0k"}' }, { body: fixture('dogpile.json') });
    const engine = dogpile();
    expect(await engine.search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'ok' });
    expect(await engine.search(req('tokio'), fetch, signal)).toMatchObject({ outcome: 'ok' });
    expect(seen.map((s) => new URL(s.url).pathname)).toEqual(['/api/token/refresh', '/api/search', '/api/search']);
    expect(header(seen[1]!.init, 'x-dogpile-token')).toBe('t0k');
    expect(JSON.parse(String(seen[1]!.init.body))).toMatchObject({ q: 'tokio', page: 1 });
  });

  it('reads and merges cookies', () => {
    const h = new Headers();
    h.append('set-cookie', 'A=1; Path=/');
    h.append('set-cookie', 'YBV=v0.2.x; Max-Age=86400');
    expect(setCookies(h)).toBe('A=1; YBV=v0.2.x');
    expect(mergeCookies('sB=v=1&vm=p', 'A=1; sB=new')).toBe('sB=new; A=1');
  });
});
