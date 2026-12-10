import { describe, expect, it } from 'vitest';
import { isSourceLink, siteOf } from './source-link.ts';

describe('source links', () => {
  it('know the site of an address', () => {
    expect(siteOf('https://www.sony.de/electronics/fx5')).toBe('sony.de');
    expect(siteOf('mailto:a@b.c')).toBeNull();
    expect(siteOf(undefined)).toBeNull();
  });

  it('are links named after their own site', () => {
    expect(isSourceLink('sony.de', 'https://www.sony.de/x')).toBe(true);
    expect(isSourceLink('CineD', 'https://www.cined.com/sony-fx5-lab-test/')).toBe(true);
    expect(isSourceLink('slashcam', 'https://www.slashcam.de/news/single/x.html')).toBe(true);
    expect(isSourceLink('Sony', 'https://www.sony.co.uk/x')).toBe(true);
    expect(isSourceLink('docs.python.org', 'https://docs.python.org/3/')).toBe(true);
    expect(isSourceLink('PetaPixel', 'https://petapixel.com/2026/07/22/x/')).toBe(true);
    expect(isSourceLink('PetaPixel: shipping', 'https://petapixel.com/2026/11/16/x/')).toBe(true);
    expect(isSourceLink('CineD – lab test', 'https://www.cined.com/x')).toBe(true);
  });

  it('leave ordinary links alone', () => {
    expect(isSourceLink('Sony Germany lists the FX5 at €5,399', 'https://www.sony.de/x')).toBe(false);
    expect(isSourceLink('the production guide', 'https://www.cined.com/x')).toBe(false);
    expect(isSourceLink('here', 'https://example.com')).toBe(false);
    expect(isSourceLink('readme', './README.md')).toBe(false);
  });
});
