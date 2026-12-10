import { describe, expect, it } from 'vitest';
import { parseFetchResult, parseSearchResults, sourceKey } from './session-sources.tsx';

describe('session sources', () => {
  it('reads titles and snippets from WebSearch results, skipping the published and page lines', () => {
    const text = `Results for "sony fx5" (via Bing · 2 results)

1. Sony FX5 review: a cinema camera for everyone
   https://www.cined.com/sony-fx5-review/
   Published: 2026-11-30
   The FX5 brings the FX3's body to a full-frame 8K sensor.
   Page: Long excerpt of the page.

2. Sony FX5 specifications
   https://petapixel.com/fx5`;
    expect(parseSearchResults(text)).toEqual([
      { url: 'https://www.cined.com/sony-fx5-review/', title: 'Sony FX5 review: a cinema camera for everyone', snippet: "The FX5 brings the FX3's body to a full-frame 8K sensor." },
      { url: 'https://petapixel.com/fx5', title: 'Sony FX5 specifications' },
    ]);
  });

  it('reads the title and the first paragraph of a WebFetch result', () => {
    const page = parseFetchResult('Source: https://petapixel.com/fx5\nTitle: FX5 hands-on\nPicture: img_ab12cd34 (…)\n\n# FX5\n\nThe **FX5** ships in [January](https://x.test/a).');
    expect(page).toEqual({ url: 'https://petapixel.com/fx5', title: 'FX5 hands-on', snippet: 'The FX5 ships in January.' });
  });

  it('keys an address without www, fragment or trailing slash', () => {
    expect(sourceKey('https://www.cined.com/sony-fx5-review/#specs')).toBe(sourceKey('https://cined.com/sony-fx5-review'));
  });
});
