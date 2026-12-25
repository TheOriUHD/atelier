/**
 * Source citations as chips: a Markdown link whose text names its own site ("[sony.de](https://www.sony.de/…)",
 * "[CineD](https://www.cined.com/…)") is a citation, shown as a small chip after the claim instead of underlined
 * text (the prompts ask for links like that, fragments/search).
 */

import { linkIsWord, linkTarget } from '@atelier/protocol';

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

/** What a chip says: which of the site's pages it is ("RAGE-StringsDatabase", not "GitHub"), unless the text says so itself. */
export function chipName(label: string, href: string): string {
  const target = linkTarget(href);
  return target && !/:\s|\s[–—|-]\s/.test(label) ? target.name : label;
}

interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

const textOf = (node: Node): string => node.value ?? node.children?.map(textOf).join('') ?? '';

/**
 * Rehype: tells links that are words of their sentence ("is on [GitHub](…).") from sources after a claim, for the link
 * renderer (`dataWord`), and moves the full stop a source stands before in front of it: "sold out [IGN](…)." reads
 * "sold out. IGN", not with a stop hanging after the chip.
 */
export function citationPlaces() {
  const visit = (parent: Node) => {
    const kids = parent.children ?? [];
    for (let i = 0; i < kids.length; i++) {
      const node = kids[i]!;
      if (node.type !== 'element') continue;
      if (node.tagName === 'pre' || node.tagName === 'code') continue;
      const href = node.tagName === 'a' ? node.properties?.href : undefined;
      if (typeof href !== 'string') {
        visit(node);
        continue;
      }
      if (!isSourceLink(textOf(node), href)) continue;
      const next = kids[i + 1];
      if (linkIsWord(kids.slice(0, i).map(textOf).join(''), kids.slice(i + 1).map(textOf).join(''))) {
        node.properties = { ...node.properties, dataWord: true };
        continue;
      }
      const before = kids[i - 1];
      const stop = next?.type === 'text' ? /^[.!?,;:]/.exec(next.value ?? '')?.[0] : undefined;
      if (stop && before?.type === 'text' && /[^\s.!?,;:]\s*$/.test(before.value ?? '') && !/[([]\s*$/.test(before.value ?? '')) {
        before.value = `${before.value!.trimEnd()}${stop} `;
        next!.value = next!.value!.slice(1);
      }
    }
  };
  return (tree: unknown) => visit(tree as Node);
}
