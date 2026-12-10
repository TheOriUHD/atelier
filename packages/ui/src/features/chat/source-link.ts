/**
 * Source citations as chips: a Markdown link whose text names its own site ("[sony.de](https://www.sony.de/…)",
 * "[CineD](https://www.cined.com/…)") is a citation, shown as a small chip after the claim instead of underlined
 * text (the prompts ask for links like that, fragments/search).
 */

/** The site a URL is on, without "www.": "sony.de". Null for anything that isn't http(s). */
export function siteOf(href: string | undefined): string | null {
  if (!href || !/^https?:/i.test(href)) return null;
  try {
    return new URL(href).hostname.toLowerCase().replace(/^www\d?\./, '');
  } catch {
    return null;
  }
}

/** Whether a link with this text and address is a citation chip. */
export function isSourceLink(text: string, href: string | undefined): boolean {
  const site = siteOf(href);
  // "PetaPixel: shipping", "CineD – lab test": the site's name and which of its pages.
  const name = text.split(/:\s|\s[–—|-]\s/)[0]!.trim().toLowerCase().replace(/^www\d?\./, '');
  if (!site || !name || name.length > 40) return false;
  if (name === site || site.endsWith(`.${name}`)) return true;
  // The site's name without its ending: "cined" for cined.com, "slashcam" for slashcam.de, "sony" for sony.co.uk.
  const label = site.split('.').find((part, i, all) => i === all.length - 2 || (all.length > 2 && i === all.length - 3 && all[i + 1]!.length <= 3));
  return name.replace(/\s+/g, '') === label;
}
