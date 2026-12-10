import { describe, expect, it } from 'vitest';
import { google, parseGoogle, unwrapGoogle } from './google.ts';

const card = (href: string, title: string, snippet: string) =>
  `<div class="zMzFAb"><a class="fuLhoc" href="${href}"><span class="CVA68e">${title}</span></a><span class="FrIlee"><span class="fYyStc">${snippet}</span></span></div>`;

describe('Google', () => {
  it('reads the basic results page and unwraps its links', () => {
    const html = `<html><body>${card('/url?q=https://www.cined.com/sony-fx5-review/&sa=U', 'Sony FX5 review', 'A cinema camera.')}${card('/url?q=https://petapixel.com/fx5&sa=U', 'FX5 specs', 'Specifications.')}${card('/search?q=more', 'More results', '')}</body></html>`;
    expect(parseGoogle(html).results).toEqual([
      { title: 'Sony FX5 review', url: 'https://www.cined.com/sony-fx5-review/', snippet: 'A cinema camera.' },
      { title: 'FX5 specs', url: 'https://petapixel.com/fx5', snippet: 'Specifications.' },
    ]);
  });

  it('reads the full page by its headings', () => {
    const html = `<html><body><div class="g"><a href="https://www.dpreview.com/fx5"><h3>FX5 hands-on</h3></a><div class="VwiC3b">First look.</div></div></body></html>`;
    expect(parseGoogle(html).results).toEqual([{ title: 'FX5 hands-on', url: 'https://www.dpreview.com/fx5', snippet: 'First look.' }]);
  });

  it('takes the JavaScript page and the "sorry" page for a block', () => {
    expect(parseGoogle('<html><head><noscript><meta http-equiv="refresh" content="0;url=/httpservice/retry/enablejs"></noscript></head><body>Please click here if you are not redirected</body></html>').blocked).toBeTruthy();
    expect(parseGoogle('<a href="https://www.google.com/sorry/index?continue=x">here</a>').blocked).toBeTruthy();
  });

  it('keeps Google\'s own links out', () => {
    expect(unwrapGoogle('/url?q=https://a.example/x')).toBe('https://a.example/x');
    expect(unwrapGoogle('https://www.google.com/search?q=x')).toBeNull();
    expect(unwrapGoogle('/search?q=x')).toBeNull();
  });

  it('answers the cookie banner and calls a redirect a block', async () => {
    let sent: Headers | undefined;
    const engine = google('https://g.test/search');
    const out = await engine.search({ query: 'fx5', freshness: 'week', allowed: [], blocked: [] }, async (url, init) => {
      sent = new Headers(init.headers);
      expect(new URL(url).searchParams.get('tbs')).toBe('qdr:w');
      return new Response(null, { status: 302, headers: { location: 'https://www.google.com/sorry/index?x=1' } });
    }, new AbortController().signal);
    expect(sent?.get('cookie')).toBe('CONSENT=YES+');
    expect(out).toEqual({ outcome: 'blocked', reason: 'Google redirected to https://www.google.com/sorry/index' });
  });
});
