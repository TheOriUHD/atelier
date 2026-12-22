import { describe, expect, it } from 'vitest';
import { blockedAddress } from './address-guard.ts';
import { createWebFetchTool, htmlToMarkdown, pageMeta } from './web-fetch.ts';
import { createWebSearchTool } from './web-search.ts';
import { SearchService, type SearchConfig } from '../search/service.ts';
import type { Clock } from '../search/limiter.ts';
import type { ToolContext } from './types.ts';

/** Every test host resolves to a public address unless a test says otherwise. */
const publicDns = { allowPrivateNetworks: () => false, lookup: async () => ['93.184.216.34'] };

const ctx: ToolContext = { sessionId: 's', messageId: 'm', callId: 'c', signal: new AbortController().signal, emit: () => {} };
/** A clock that never waits, so rate limits don't slow tests. */
const instantClock = (): Clock => ({ now: () => Date.now(), random: () => 0, sleep: async () => {} });
const text = (out: { content: { type: string; text?: string }[] }) => out.content.map((c) => c.text ?? '').join('');

const ARTICLE = `<!doctype html><html><head><title>Release notes</title></head><body>
<nav><a href="/">Home</a> <a href="/pricing">Pricing</a></nav>
<article><h1>Release notes</h1>
<p>Version 2.4 ships <strong>faster sync</strong> and a new <a href="/docs/sync">sync guide</a>. ${'Details follow. '.repeat(30)}</p>
<p>Upgrade with <code>npm i app@2.4</code>.</p></article>
<footer>© Example</footer></body></html>`;

describe('WebFetch', () => {
  it('returns the main content as Markdown with absolute links', () => {
    const md = htmlToMarkdown(ARTICLE, 'https://example.com/blog/2-4');
    expect(md).toContain('**faster sync**');
    expect(md).toContain('(https://example.com/docs/sync)');
    expect(md).toContain('`npm i app@2.4`');
    expect(md).not.toContain('Pricing');
  });

  it('takes the photo of the product a page sells over the site’s own picture, and never a logo', () => {
    const page = (data: unknown, og: string) => `<html><head><meta property="og:image" content="${og}"><script type="application/ld+json">${JSON.stringify(data)}</script></head><body></body></html>`;
    const image = (data: unknown, og = '/dam/shop-global-og-image.png') => pageMeta(page(data, og), 'https://shop.example/p/1').image;
    expect(image({ '@graph': [{ '@type': 'WebSite' }, { '@type': 'Product', name: 'Mouse', image: ['/mouse.jpg', '/back.jpg'] }] })).toBe('https://shop.example/mouse.jpg');
    expect(image([{ '@type': 'ProductGroup', name: 'Mouse', hasVariant: [{ '@type': 'Product', image: { url: 'https://cdn.example/m.webp' } }] }])).toBe('https://cdn.example/m.webp');
    // Several products are a list; its page's own picture stands, unless that is a logo.
    const list = [{ '@type': 'Product', name: 'A', sku: '1', image: '/a.jpg' }, { '@type': 'Product', name: 'B', sku: '2', image: '/b.jpg' }];
    expect(image(list, '/lead.jpg')).toBe('https://shop.example/lead.jpg');
    expect(image(list)).toBeUndefined();
    expect(image(list, '/img/logo.png')).toBeUndefined();
  });

  it('heads the result with the title and keeps the lead picture for the reply, never an SVG', async () => {
    const page = (image: string) =>
      `<html><head><meta property="og:title" content="FX5 review"><meta property="og:image" content="${image}"></head><body><article><p>${'Text. '.repeat(60)}</p></article></body></html>`;
    const kept: string[] = [];
    const make = (image: string, type: string) =>
      createWebFetchTool({
        ...publicDns,
        summarize: async () => null,
        keepPicture: async (bytes, mime) => (kept.push(mime), 'ab12cd34'.padEnd(64, '0')),
        fetch: async (url) =>
          url.includes('/img/') ? new Response(new Uint8Array(4_000), { headers: { 'content-type': type } }) : new Response(page(image), { headers: { 'content-type': 'text/html' } }),
      });
    const out = await make('/img/lead.jpg', 'image/jpeg').run({ url: 'https://news.example/fx5' }, ctx);
    expect(text(out)).toMatch(/^Source: https:\/\/news\.example\/fx5\nTitle: FX5 review\nPicture: img_ab12cd34 \(the page's lead picture; a reply shows it with !\[what it shows\]\(atelier-image:img_ab12cd34\)\)\n\n/);
    expect(out.pictures).toEqual([{ blob: 'ab12cd34'.padEnd(64, '0'), mime: 'image/jpeg', url: 'https://news.example/img/lead.jpg' }]);
    const svg = await make('/img/lead.svg', 'image/svg+xml').run({ url: 'https://news.example/fx5' }, ctx);
    expect(svg.pictures).toBeUndefined();
    expect(text(svg)).not.toContain('Picture:');
    expect(kept).toEqual(['image/jpeg']);
  });

  it('follows same-host redirects and reports cross-host ones', async () => {
    const seen: string[] = [];
    const tool = createWebFetchTool({
      ...publicDns,
      summarize: async () => null,
      fetch: async (url) => {
        seen.push(url);
        if (url.endsWith('/old')) return new Response(null, { status: 301, headers: { location: '/new' } });
        if (url.endsWith('/new')) return new Response(ARTICLE, { headers: { 'content-type': 'text/html' } });
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } });
      },
    });
    expect(text(await tool.run({ url: 'https://example.com/old' }, ctx))).toContain('faster sync');
    expect(seen).toEqual(['https://example.com/old', 'https://example.com/new']);
    const out = await tool.run({ url: 'https://example.com/elsewhere' }, ctx);
    expect(text(out)).toBe('https://example.com/elsewhere redirects to https://evil.example/x. Fetch that URL to continue.');
    expect(out.isError).toBeUndefined();
  });

  it('answers a prompt with the summarizer, or returns the page when there is none', async () => {
    const page = async () => new Response('plain facts', { headers: { 'content-type': 'text/plain' } });
    const withModel = createWebFetchTool({
      ...publicDns, fetch: page, summarize: async (content, prompt) => `${prompt} → ${content}` });
    expect(text(await withModel.run({ url: 'https://a.io/x', prompt: 'What?' }, ctx))).toBe('Source: https://a.io/x\n\nWhat? → plain facts');
    const without = createWebFetchTool({
      ...publicDns, fetch: page, summarize: async () => null });
    expect(text(await without.run({ url: 'https://a.io/x', prompt: 'What?' }, ctx))).toBe('Source: https://a.io/x\n\nplain facts');
  });

  it('rejects other schemes, HTTP errors and unreadable content', async () => {
    const tool = createWebFetchTool({
      ...publicDns,
      summarize: async () => null,
      fetch: async (url) => (url.includes('404') ? new Response('', { status: 404 }) : new Response(new Uint8Array(4), { headers: { 'content-type': 'image/png' } })),
    });
    expect((await tool.run({ url: 'file:///etc/passwd' }, ctx)).isError).toBe(true);
    expect(text(await tool.run({ url: 'https://a.io/404' }, ctx))).toContain('HTTP 404');
    expect(text(await tool.run({ url: 'https://a.io/img' }, ctx))).toContain("Can't read image/png");
  });
});

describe('WebFetch address guard', () => {
  const fetchOk = async () => new Response('secret', { headers: { 'content-type': 'text/plain' } });
  const tool = (addresses: string[], allowPrivate = false) => createWebFetchTool({ fetch: fetchOk, summarize: async () => null, allowPrivateNetworks: () => allowPrivate, lookup: async () => addresses });

  it.each([
    [['127.0.0.1'], 'this machine'],
    [['::1'], 'this machine'],
    [['169.254.169.254'], 'link-local'],
    [['10.0.0.5'], 'private network'],
    [['93.184.216.34', '192.168.1.10'], 'private network'],
    [['::ffff:127.0.0.1'], 'this machine'],
  ])('refuses %j', async (addresses, why) => {
    const out = await tool(addresses).run({ url: 'https://looks-public.example/x' }, ctx);
    expect(out.isError).toBe(true);
    expect(text(out)).toContain(why);
  });

  it('allows private networks when the admin enabled them, but never this machine', async () => {
    expect((await tool(['192.168.1.10'], true).run({ url: 'http://nas.lan/docs' }, ctx)).isError).toBeUndefined();
    expect((await tool(['127.0.0.1'], true).run({ url: 'http://localhost:7340/api' }, ctx)).isError).toBe(true);
  });

  it('refuses URLs with credentials and stops reading oversized bodies', async () => {
    expect(text(await tool(['93.184.216.34']).run({ url: 'https://user:pw@example.com/' }, ctx))).toContain('credentials');
    const huge = createWebFetchTool({
      ...publicDns,
      summarize: async () => null,
      fetch: async () => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1024 * 1024)) }), { headers: { 'content-type': 'text/plain' } }),
    });
    expect(text(await huge.run({ url: 'https://example.com/stream' }, ctx))).toBe('The response is too large.');
  });
});

describe('WebSearch', () => {
  /** A tool over a real SearchService whose network is `respond`; pages for the open-web engines are served by it too. */
  function tool(config: SearchConfig, respond: (url: string, init: RequestInit) => Response) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return respond(url, init);
    };
    const service = new SearchService({ fetch, config: async () => config, clock: instantClock(), coreOnly: true });
    return { t: createWebSearchTool({ service }), calls };
  }
  const results = [
    { title: 'Docs', url: 'https://docs.example.com/a', content: 'Snippet <b>one</b> atelier' },
    { title: 'Spam', url: 'https://spam.io/b', content: 'two atelier' },
  ];

  it('queries SearXNG as JSON and applies domain filters', async () => {
    const { t, calls } = tool({ provider: 'searxng', url: 'http://searx.lan' }, () => Response.json({ results }));
    const out = text(await t.run({ query: 'atelier', blocked_domains: ['spam.io'] }, ctx));
    expect(calls[0]!.url).toBe('http://searx.lan/search?q=atelier+-site%3Aspam.io&format=json');
    expect(out).toBe('1. Docs\n   https://docs.example.com/a\n   Snippet <b>one</b> atelier\n\n(via SearXNG · 1 result)');
    expect(text(await t.run({ query: 'atelier', allowed_domains: ['example.com'] }, ctx))).toContain('docs.example.com');
  });

  it('explains how to enable SearXNG JSON output', async () => {
    const { t } = tool({ provider: 'searxng', url: 'http://searx.lan' }, () => new Response('', { status: 403 }));
    const out = await t.run({ query: 'x y' }, ctx);
    expect(out.isError).toBe(true);
    expect(text(out)).toContain('search.formats');
  });

  it('sends the Brave token as a header and strips markup from snippets', async () => {
    const { t, calls } = tool({ provider: 'brave', apiKey: 'brv' }, () =>
      Response.json({ web: { results: [{ title: 'Docs', url: 'https://docs.example.com/a', description: 'Snippet <strong>one</strong> q' }] } }),
    );
    expect(text(await t.run({ query: 'q q' }, ctx))).toContain('Snippet one q');
    expect((calls[0]!.init.headers as Record<string, string>)['X-Subscription-Token']).toBe('brv');
  });

  it('posts to Tavily with a bearer key; a provider without its key is the built-in search', async () => {
    const { t, calls } = tool({ provider: 'tavily', apiKey: 'tv' }, () => Response.json({ results }));
    await t.run({ query: 'atelier' }, ctx);
    expect(calls[0]!.init.method).toBe('POST');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tv');
    const missing = tool({ provider: 'tavily' }, () => new Response('', { status: 500 }));
    await missing.t.run({ query: 'atelier' }, ctx);
    expect(missing.calls[0]!.url).not.toContain('tavily');
  });
});

describe('the address guard and IPv6', () => {
  it.each([
    ['::ffff:7f00:1', 'this machine'],
    ['::ffff:127.0.0.1', 'this machine'],
    ['::ffff:a9fe:a9fe', 'a link-local address (cloud metadata)'],
    ['::ffff:a00:1', 'a private network address'],
    ['::7f00:1', 'this machine'],
    ['64:ff9b::7f00:1', 'this machine'],
    ['64:ff9b::a9fe:a9fe', 'a link-local address (cloud metadata)'],
    ['2002:7f00:1::', 'this machine'],
    ['2002:c0a8:101::', 'a private network address'],
    ['0:0:0:0:0:ffff:7f00:1', 'this machine'],
    ['::1', 'this machine'],
    ['::', 'this machine'],
    ['0:0:0:0:0:0:0:1', 'this machine'],
    ['fe80::1', 'a link-local address'],
    ['fe80::1%eth0', 'a link-local address'],
    ['febf::1', 'a link-local address'],
    ['fc00::1', 'a private network address'],
    ['fd12:3456::1', 'a private network address'],
    ['ff02::1', 'a multicast address'],
  ])('refuses %s', (ip, why) => {
    expect(blockedAddress(ip, false)).toBe(why);
  });

  it.each(['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '::ffff:808:808', '93.184.216.34', '2002:808:808::', '64:ff9b::808:808'])('lets %s through', (ip) => {
    expect(blockedAddress(ip, false)).toBeNull();
  });

  it('keeps private networks open when they are allowed, but never this machine', () => {
    expect(blockedAddress('::ffff:a00:1', true)).toBeNull();
    expect(blockedAddress('fd12::1', true)).toBeNull();
    expect(blockedAddress('::ffff:7f00:1', true)).toBe('this machine');
  });
});
