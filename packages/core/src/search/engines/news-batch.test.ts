import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Fetcher, SearchRequest } from '../types.ts';
import { braveNews, parseBraveNews } from './brave-news.ts';
import { ddgNews, parseDdgNews, parseDdgToken } from './ddg-news.ts';
import { parseDiscourse } from './discourse.ts';
import { parseLemmyComments, parseLemmyPosts } from './lemmy.ts';
import { parseMastodon } from './mastodon.ts';
import { agoDate, challenge, plainMarkdown } from './news-shared.ts';
import { parseQwantNews, qwantNews } from './qwant-news.ts';
import { parseReddit, reddit } from './reddit.ts';
import { parseReuters, reuters } from './reuters.ts';
import { parseSepiaSearch } from './sepiasearch.ts';
import { parseTagesschau, tagesschau } from './tagesschau.ts';
import { parseTootfinder } from './tootfinder.ts';
import { parseWikinews } from './wikinews.ts';
import { parseYahooNews, yahooNews, yahooTarget } from './yahoo-news.ts';
import { parseYouTube, youtube } from './youtube.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', '__fixtures__', name), 'utf8');
const signal = new AbortController().signal;
const req = (query: string, extra: Partial<SearchRequest> = {}): SearchRequest => ({ query, allowed: [], blocked: [], ...extra });

/** A fetcher that answers from a list, in order, and records what was asked. */
function answers(...pages: { status?: number; body: string }[]): Fetcher & { urls: string[] } {
  const urls: string[] = [];
  const fetch: Fetcher = async (url) => {
    urls.push(url);
    const next = pages.shift() ?? { body: '' };
    return new Response(next.body, { status: next.status ?? 200 });
  };
  return Object.assign(fetch, { urls });
}

const NOW = Date.parse('2026-12-10T22:00:00Z');

describe('news engines', () => {
  it('reads DuckDuckGo News and its token page', () => {
    expect(parseDdgToken(fixture('ddg-news-token.html'))).toEqual({ vqd: '4-206583774705813320478436205414275452789' });
    expect(parseDdgToken(fixture('ddg-news-challenge.html')).blocked).toMatch(/anomaly/);
    const { results } = parseDdgNews(fixture('ddg-news.json'));
    expect(results).toHaveLength(5);
    expect(results[0]).toMatchObject({ url: expect.stringMatching(/^https:\/\//), source: expect.any(String), published: expect.stringMatching(/^2026-/) });
    expect(results.every((r) => !/<b>|&#x27;/.test(r.title + r.snippet))).toBe(true);
  });

  it('treats a challenged DuckDuckGo token page as a block and never uses its token', async () => {
    const fetch = answers({ status: 202, body: fixture('ddg-news-challenge.html') });
    expect(await ddgNews().search(req('nvidia'), fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(fetch.urls).toHaveLength(1);
    const ok = answers({ body: fixture('ddg-news-token.html') }, { body: fixture('ddg-news.json') });
    expect(await ddgNews().search(req('nvidia', { freshness: 'week' }), ok, signal)).toMatchObject({ outcome: 'ok' });
    expect(ok.urls[1]).toMatch(/news\.js\?.*vqd=4-2065.*&df=w/);
  });

  it('reads Brave News with the outlet and a relative time', () => {
    const { results } = parseBraveNews(fixture('brave-news.html'), NOW);
    expect(results).toHaveLength(5);
    expect(results[0]).toMatchObject({ url: expect.stringMatching(/^https:\/\/www\.tagesschau\.de\//), source: 'Tagesschau', published: expect.any(String) });
    expect(results[0]!.title).toContain('Nvidia');
    expect(Date.parse(results[0]!.published!)).toBe(NOW - 17 * 3_600_000);
  });

  it('drops Brave News stories outside the freshness window', async () => {
    const all = parseBraveNews(fixture('brave-news.html')).results;
    const attempt = await braveNews().search(req('nvidia', { freshness: 'day' }), answers({ body: fixture('brave-news.html') }), signal);
    const kept = attempt.outcome === 'ok' ? attempt.results : [];
    expect(kept.length).toBeLessThanOrEqual(all.length);
    expect(kept.every((r) => !r.published || Date.parse(r.published) >= Date.now() - 86_400_000)).toBe(true);
  });

  it('reads Yahoo News (unverified: hand-built fixture) and unwraps its redirects', () => {
    expect(yahooTarget('https://r.search.yahoo.com/_ylt=A/RV=2/RU=https%3a%2f%2fexample.com%2fa%3fid%3d2/RK=2/RS=x-')).toBe('https://example.com/a?id=2');
    const { results } = parseYahooNews(fixture('yahoo-news.html'), NOW);
    expect(results.map((r) => r.url)).toEqual(['https://www.reuters.com/technology/nvidia-results-2026-12-09/', 'https://apnews.com/article/nvidia-earnings-chips-0f1e2d/', 'https://www.theverge.com/2026/11/20/nvidia-gpu/']);
    expect(results[0]).toMatchObject({ source: 'Reuters', published: new Date(NOW - 3 * 3_600_000).toISOString() });
    expect(results[2]!.published).toMatch(/^2026-11-20/);
  });

  it("recognises Yahoo's Cloudflare block", async () => {
    expect(parseYahooNews(fixture('yahoo-news-blocked.html')).blocked).toMatch(/Cloudflare/);
    expect(await yahooNews().search(req('nvidia'), answers({ status: 403, body: fixture('yahoo-news-blocked.html') }), signal)).toMatchObject({ outcome: 'blocked', reason: expect.stringMatching(/Cloudflare.*403/) });
  });

  it('reads Qwant News (unverified: hand-built fixture) and its refusals', async () => {
    const { results } = parseQwantNews(fixture('qwant-news.json'));
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ source: 'BBC News', published: new Date(1796904300000).toISOString() });
    expect(parseQwantNews(fixture('qwant-news-blocked.json')).blocked).toMatch(/error 50/);
    expect(parseQwantNews('{"status":"error","url":"https://geo.captcha-delivery.com/x","data":{"error_code":27}}').blocked).toMatch(/captcha/);
    expect(await qwantNews().search(req('nvidia'), answers({ status: 403, body: fixture('qwant-news-blocked.json') }), signal)).toMatchObject({ outcome: 'blocked' });
  });

  it('reads Reuters (unverified: hand-built fixture) and its DataDome wall', async () => {
    const { results } = parseReuters(fixture('reuters.json'));
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ url: 'https://www.reuters.com/technology/nvidia-ceo-apologizes-lawmakers-2026-12-10/', source: 'Reuters', published: '2026-12-10T18:04:00.000Z' });
    expect(results[0]!.snippet).toMatch(/^Technology: /);
    expect(challenge(fixture('reuters-blocked.html'))).toMatch(/DataDome/);
    const fetch = answers({ status: 401, body: fixture('reuters-blocked.html') });
    expect(await reuters().search(req('nvidia', { freshness: 'week' }), fetch, signal)).toMatchObject({ outcome: 'blocked', reason: expect.stringMatching(/DataDome/) });
    expect(decodeURIComponent(fetch.urls[0]!)).toMatch(/"start_date":"20\d\d-/);
  });

  it('reads Tagesschau stories and leaves out stream-only videos', async () => {
    const { results } = parseTagesschau(fixture('tagesschau.json'));
    expect(results.length).toBe(4);
    expect(results[0]).toMatchObject({ url: expect.stringMatching(/^https:\/\/www\.tagesschau\.de\//), source: 'tagesschau', published: expect.stringMatching(/^2026-12-10T19:27/) });
    expect(results[0]!.snippet).toContain('Nordrhein-Westfalen');
    const fresh = await tagesschau().search(req('klima', { freshness: 'day' }), answers({ body: fixture('tagesschau.json') }), signal);
    expect(fresh.outcome === 'ok' ? fresh.results.length : 0).toBeLessThanOrEqual(results.length);
  });

  it('reads Wikinews and rules out articles last edited before the window', () => {
    const { results } = parseWikinews(fixture('wikinews.json'));
    expect(results).toHaveLength(5);
    expect(results[0]).toMatchObject({ url: expect.stringMatching(/^https:\/\/en\.wikinews\.org\/wiki\/Pope_Leo_XIV/), source: 'Wikinews' });
    expect(results[0]!.snippet).not.toMatch(/<|&#039;/);
    expect(parseWikinews(fixture('wikinews.json'), undefined, new Date('2026-12-01')).results).toEqual([]);
  });
});

describe('community engines', () => {
  it('reads Reddit threads (unverified: hand-built fixture), skipping NSFW and non-posts', async () => {
    const { results } = parseReddit(fixture('reddit.json'));
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ url: 'https://www.reddit.com/r/rust/comments/abc123/is_tokio_still_the_default_async_runtime_in_2026/', source: 'Reddit, r/rust' });
    expect(results[0]!.snippet).toBe('Score 412, 187 comments. I\'m starting a new project and wonder whether smol is worth a look.');
    expect(results[1]!.snippet).toContain('Link: https://blog.rust-lang.org/');
    const fetch = answers({ status: 403, body: fixture('reddit-blocked.html') });
    expect(await reddit().search(req('rust async', { freshness: 'month' }), fetch, signal)).toMatchObject({ outcome: 'blocked', reason: expect.stringMatching(/network-security/) });
    expect(fetch.urls[0]).toMatch(/[?&]t=month/);
  });

  it('reads Lemmy posts and comments', () => {
    const posts = parseLemmyPosts(fixture('lemmy-posts.json')).results;
    expect(posts.length).toBeGreaterThanOrEqual(4);
    expect(posts[0]).toMatchObject({ url: expect.stringMatching(/^https:\/\//), source: expect.stringMatching(/^Lemmy, c\/\w+@/), published: expect.any(String) });
    expect(posts.every((r) => !/^#|\*\*/.test(r.snippet))).toBe(true);
    const comments = parseLemmyComments(fixture('lemmy-comments.json')).results;
    expect(comments).toHaveLength(4);
    expect(comments[0]!.title).toMatch(/^Comment on: Why Rust/);
    expect(comments[0]!.source).toMatch(/^Lemmy, c\/rust@[\w.-]+$/);
  });

  it('reads Mastodon accounts and hashtags', () => {
    const { results } = parseMastodon(fixture('mastodon.json'));
    expect(results.filter((r) => r.title.startsWith('#'))).toHaveLength(3);
    expect(results.find((r) => r.title.startsWith('#'))!.snippet).toMatch(/^Used \d+ times by \d+ accounts/);
    const account = results.find((r) => r.title.includes('(@'))!;
    expect(account.snippet).not.toMatch(/<[a-z]/);
  });

  it('reads Tootfinder posts as UTC', () => {
    const { results } = parseTootfinder(fixture('tootfinder.json'));
    expect(results).toHaveLength(5);
    expect(results[0]).toMatchObject({ url: 'https://zirk.us/@shacker/117379419154001275', title: 'Rust Bucket galore, Taipei, Taiwan', source: 'Mastodon, @shacker@zirk.us', published: '2026-10-03T22:49:57.000Z' });
    expect(parseTootfinder(`notice\n${fixture('tootfinder.json')}`).results).toHaveLength(5);
  });

  it('reads YouTube from the embedded data and asks for an upload window', async () => {
    const { results } = parseYouTube(fixture('youtube.html'), NOW);
    expect(results).toHaveLength(5);
    expect(results[0]).toMatchObject({ title: 'Async Rust explained in 20 minutes', url: 'https://www.youtube.com/watch?v=wXtngLBkK4Q', source: expect.stringMatching(/^YouTube, /), published: expect.any(String) });
    expect(results[0]!.snippet).toMatch(/^Video, \d/);
    const consent = '<html><body><form action="https://consent.youtube.com/save" method="POST"></form></body></html>';
    expect(parseYouTube(consent).blocked).toMatch(/consent/);
    const fetch = answers({ body: fixture('youtube.html') });
    await youtube().search(req('rust async', { freshness: 'week' }), fetch, signal);
    expect(new URL(fetch.urls[0]!).searchParams.get('sp')).toBe('EgIIAw==');
  });

  it('reads a Discourse forum, one result per topic', () => {
    const { results } = parseDiscourse(fixture('discourse.json'));
    expect(results.length).toBeGreaterThanOrEqual(3);
    expect(new Set(results.map((r) => r.url.split('/')[5])).size).toBe(results.length);
    expect(results[0]).toMatchObject({ url: 'https://discuss.python.org/t/pep-814-add-frozendict-built-in-type/104854', source: 'discuss.python.org', published: '2025-11-13T09:53:50.715Z' });
    expect(results[0]!.snippet).toMatch(/^139 replies|^138 replies/);
  });

  it('reads SepiaSearch (PeerTube) videos', () => {
    const { results } = parseSepiaSearch(fixture('sepiasearch.json'));
    expect(results).toHaveLength(5);
    expect(results[0]).toMatchObject({ url: 'https://tilvids.com/videos/watch/a34247b0-12b6-456f-b8b8-d098e3a3a88a', source: 'PeerTube, Thunderbird@tilvids.com' });
    expect(results[0]!.snippet).toMatch(/^Video, 44:31, 133 views\./);
  });
});

describe('news helpers', () => {
  it('reads relative and absolute dates', () => {
    expect(agoDate('17 hours ago', NOW)).toBe(new Date(NOW - 17 * 3_600_000).toISOString());
    expect(agoDate('a day ago', NOW)).toBe(new Date(NOW - 86_400_000).toISOString());
    expect(agoDate('5h', NOW)).toBe(new Date(NOW - 5 * 3_600_000).toISOString());
    expect(agoDate('Streamed 2 years ago', NOW)).toBe(new Date(NOW - 2 * 31_536_000_000).toISOString());
    expect(agoDate('Streamed 2h ago', NOW)).toBe(new Date(NOW - 2 * 3_600_000).toISOString());
    expect(agoDate('3mo ago', NOW)).toBe(new Date(NOW - 3 * 2_592_000_000).toISOString());
    expect(agoDate('Nov 20, 2026', NOW)).toBe('2026-11-20T00:00:00.000Z');
    expect(agoDate('soon', NOW)).toBeUndefined();
  });

  it('turns Markdown into plain text', () => {
    expect(plainMarkdown('# Title\n\n**bold** and [a link](https://x.y) ![img](https://i)\n> quote')).toBe('Title bold and a link quote');
  });

  it('does not take an ordinary page for a challenge', () => {
    expect(challenge(fixture('tagesschau.json'))).toBeNull();
    expect(challenge(fixture('youtube.html'))).toBeNull();
  });
});
