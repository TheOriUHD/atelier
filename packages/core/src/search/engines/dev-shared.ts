/**
 * What the developer engines (code hosts, package registries, documentation and technical wikis) share: one request,
 * the same reading of refusals, and the query cut down to what a registry's name search can match.
 */
import type { Attempt, Engine, Fetcher, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { aboutQuery, clean, decodeEntities, isoDate, keywords } from '../text.ts';
import { BROWSER_HEADERS, limited, page } from './common.ts';

export const API_HEADERS = { 'User-Agent': 'Atelier (self-hosted assistant)', Accept: 'application/json' };

/** Pages that are a bot check, not an answer: Fastly's client challenge (PyPI), Cloudflare, Anubis (sourcehut, Gitea hosts). */
const CHALLENGE = /<title>\s*(?:Client Challenge|Just a moment|Attention Required|Making sure you(?:'|&#39;)re not a bot)|cf-chl-|challenge-platform|anubis_challenge|id="anubis|verify you are human|captcha/i;

export function challenged(body: string): boolean {
  return CHALLENGE.test(body.slice(0, 20_000));
}

export function readJson<T>(body: string): T | undefined {
  try {
    return JSON.parse(body) as T;
  } catch {
    return undefined;
  }
}

/** Markup gone, entities decoded, one line. For the highlighted snippets search APIs send. */
export function plain(html: string | null | undefined, max: number): string {
  return clean(decodeEntities((html ?? '').replace(/<[^>]+>/g, ' ')), max);
}

export function count(n: number | null | undefined): string {
  return Math.round(n ?? 0).toLocaleString('en-US');
}

export function plural(n: number | null | undefined, word: string): string {
  return `${count(n)} ${word}${n === 1 ? '' : 's'}`;
}

/** `published` only when the date reads. */
export function dated(value: string | number | null | undefined): { published?: string } {
  const published = isoDate(value);
  return published ? { published } : {};
}

/** Words that say what is wanted from a package rather than which package. */
const ABOUT = /^(?:package|packages|library|libraries|lib|module|modules|crate|crates|gem|gems|image|images|plugin|release|releases|changelog|docs?|documentation|guide|tutorial|how|install|installation|setup|error|errors|issue|issues|fix|version|versions|example|examples|vs|versus|best|latest|new|alternative|alternatives|use|using|npm|pypi|pip|cargo|go|golang|ruby|php|composer|perl|cpan|elixir|hex|docker|rust|python|node|javascript|js|typescript|ts)$/i;

/**
 * The subject of the query for a registry's name search: a sentence finds nothing there. Version numbers and the
 * words around the subject go; if nothing is left, the plain keywords do.
 */
export function subject(query: string, max = 3): string {
  const words = keywords(query);
  const kept = words.filter((k) => !ABOUT.test(k) && !/^v?\d+(?:\.\d+)*$/.test(k));
  return (kept.length ? kept : words).slice(0, max).join(' ');
}

export interface DevSpec {
  id: string;
  name: string;
  family: string;
  gapMs: number;
  kind: 'api' | 'web';
  /** The request for one query. Headers default to the API or browser set, by `kind`. */
  request(req: SearchRequest): { url: string; init?: RequestInit };
  parse(body: string): Parsed;
  /** Share of the query's words a result must carry (aboutQuery); 0 keeps everything the engine ranked. */
  share?: number;
}

/** One engine from a spec: fetch, read refusals as `blocked`, parse, keep what is about the query. */
export function devEngine(spec: DevSpec): Engine {
  return {
    id: spec.id,
    name: spec.name,
    family: spec.family,
    gapMs: spec.gapMs,
    kind: spec.kind,
    async search(req: SearchRequest, fetch: Fetcher, signal: AbortSignal): Promise<Attempt> {
      const { url, init } = spec.request(req);
      const headers = { ...(spec.kind === 'web' ? { ...BROWSER_HEADERS, Accept: 'text/html,application/xhtml+xml' } : API_HEADERS), ...((init?.headers as Record<string, string> | undefined) ?? {}) };
      const got = await page(fetch, url, { ...init, headers }, signal);
      if ('failed' in got) return got.failed;
      if (limited(got.status)) return { outcome: 'blocked', reason: `${spec.name} answered HTTP ${got.status}` };
      if (challenged(got.body)) return { outcome: 'blocked', reason: `${spec.name} asked for a challenge` };
      if (got.status >= 400) return { outcome: 'error', reason: `${spec.name} answered HTTP ${got.status}` };
      const parsed = spec.parse(got.body);
      if (parsed.blocked) return { outcome: 'blocked', reason: parsed.blocked };
      const share = spec.share ?? 0.3;
      const results = share > 0 ? parsed.results.filter((r) => aboutQuery(req.query, r, share)) : parsed.results;
      return results.length ? { outcome: 'ok', results } : { outcome: 'empty' };
    },
  };
}

interface MediaWikiBody {
  query?: { search?: { title?: string; snippet?: string; timestamp?: string; ns?: number }[] };
  error?: { code?: string; info?: string };
}

/** Titles of translated pages ("Systemd (Italiano)"): the English page is the one meant. */
const TRANSLATED = /\s\((?:Deutsch|Español|Français|Italiano|Português|Русский|日本語|简体中文|正體中文|Polski|Česky|Čeština|Magyar|Türkçe|Ελληνικά|Nederlands|Suomi|Svenska|Dansk|Українська|한국어|العربية|עברית|Bahasa Indonesia|Català|Српски|Slovenský|Lietuvių|Български|Hrvatski|Norsk|Română|ไทย|Tiếng Việt|فارسی)\)$/;

/** A MediaWiki `list=search` answer (Arch Wiki, Gentoo Wiki); `pages` is where a title is appended to make its link. Snippets are wikitext: links and templates are unwrapped. */
export function parseMediaWiki(body: string, pages: string, source: string): Parsed {
  const json = readJson<MediaWikiBody>(body);
  if (!json) return { results: [] };
  if (json.error?.code === 'ratelimited') return { results: [], blocked: `${source} asked for a pause` };
  const results: SearchResult[] = (json.query?.search ?? []).flatMap((hit) => {
    if (!hit.title || TRANSLATED.test(hit.title)) return [];
    const text = decodeEntities((hit.snippet ?? '').replace(/<[^>]+>/g, ''))
      .replace(/\[\[[a-z]{2,3}(?:-[a-z]+)?:[^\]]*\]\]/gi, ' ') // interlanguage links
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
      .replace(/\{\{[^{}|]*\|?([^{}]*)\}\}/g, '$1')
      .replace(/'{2,}|^#redirect\b/gi, '');
    return [
      {
        title: clean(hit.title, 200),
        url: `${pages}${encodeURIComponent(hit.title.replace(/ /g, '_')).replace(/%2F/g, '/')}`,
        snippet: clean(text, 400),
        source,
        ...dated(hit.timestamp),
      },
    ];
  });
  return { results };
}

/** The request for a MediaWiki search API. */
export function mediaWikiRequest(api: string, query: string): string {
  const url = new URL(api);
  for (const [k, v] of Object.entries({ action: 'query', list: 'search', srsearch: query, srlimit: '8', srprop: 'snippet|timestamp', format: 'json', formatversion: '2' })) url.searchParams.set(k, v);
  return url.href;
}
