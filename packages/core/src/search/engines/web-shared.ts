/** Small pieces the general web engines share (Startpage, Qwant, Mojeek, Yahoo, Yandex, …). */
import type { Attempt, Freshness, Parsed, SearchRequest } from '../types.ts';
import { FRESHNESS_DAYS, operators } from '../text.ts';
import { limited, page } from './common.ts';

/** The query with the domain filters as `site:` operators, for engines that read them. */
export function withOperators(req: SearchRequest): string {
  return [req.query, operators(req.allowed, req.blocked)].filter(Boolean).join(' ');
}

/** The first day of the freshness window. */
export function since(freshness: Freshness, now = new Date()): Date {
  return new Date(now.getTime() - FRESHNESS_DAYS[freshness] * 86_400_000);
}

/** The cookies a response sets, as one `Cookie` header value (`a=1; b=2`); empty when there are none. */
export function setCookies(headers: Headers): string {
  const lines = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const all = lines.length ? lines : (headers.get('set-cookie') ?? '').split(/,(?=\s*[\w.-]+=)/);
  return all
    .map((line) => line.split(';')[0]!.trim())
    .filter((pair) => /^[\w.-]+=/.test(pair))
    .join('; ');
}

/** Two cookie header values as one; a later value for the same name wins. */
export function mergeCookies(...values: string[]): string {
  const jar = new Map<string, string>();
  for (const value of values)
    for (const pair of value.split(';')) {
      const at = pair.indexOf('=');
      if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

/** A page's own status or text says it is a challenge or a block. */
export function challengeText(text: string): boolean {
  return /captcha|unusual traffic|verify you are (a )?human|are you a robot|just a moment|attention required|enable javascript and cookies|anubis_challenge|access denied/i.test(text);
}

type Got = Awaited<ReturnType<typeof page>>;

/** The attempt a page makes: failures, refusals and errors by status, then what the parser found. */
export function finish(name: string, got: Got, parse: (body: string) => Parsed): Attempt {
  if ('failed' in got) return got.failed;
  if (limited(got.status)) return { outcome: 'blocked', reason: `${name} answered HTTP ${got.status}` };
  if (got.status >= 300 && got.status < 400) {
    const to = got.headers.get('location') ?? '';
    return challengeText(to) || /antispider|verify|checkCode/i.test(to) ? { outcome: 'blocked', reason: `${name} sent the request to a challenge` } : { outcome: 'error', reason: `${name} answered HTTP ${got.status}` };
  }
  if (got.status >= 400) return { outcome: 'error', reason: `${name} answered HTTP ${got.status}` };
  let parsed: Parsed;
  try {
    parsed = parse(got.body);
  } catch {
    return challengeText(got.body.slice(0, 4000)) ? { outcome: 'blocked', reason: `${name} asked for a challenge` } : { outcome: 'error', reason: `${name} sent a page that could not be read` };
  }
  if (parsed.blocked) return { outcome: 'blocked', reason: parsed.blocked };
  return parsed.results.length ? { outcome: 'ok', results: parsed.results } : { outcome: 'empty' };
}

/** The text of a page's `<title>` and the start of its body, for challenge checks on pages without results. */
export function pageHead(document: { title?: string; querySelector(selector: string): { textContent: string | null } | null }, chars = 800): string {
  return `${document.title ?? ''} ${document.querySelector('body')?.textContent?.slice(0, chars) ?? ''}`;
}
