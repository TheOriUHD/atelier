/**
 * A citation in a reply (source-link.ts): a small chip after the claim. Pointing at it or pressing it opens a card with
 * the page's site, title and a line of it, from what the conversation's searches and fetches returned
 * (session-sources.tsx), and an Open button. Nothing is fetched to show the card.
 */
import { ArrowUpRight } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/index.ts';
import { openExternal } from '../../lib/platform.ts';
import { useSourcePage } from './session-sources.tsx';
import { siteOf } from './source-link.ts';

export function SourceChip({ href, label }: { href: string; label: string }) {
  const page = useSourcePage(href);
  const site = siteOf(href) ?? href;
  const open = () => openExternal(href);
  return (
    <Popover>
      <PopoverTrigger openOnHover delay={250} closeDelay={150} data-source="" aria-label={`Source: ${site}`} className="atelier-source-chip">
        <span className="truncate">{label}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 p-0">
        <button type="button" onClick={open} className="flex w-full flex-col gap-1 rounded-2xl px-4 py-3 text-left outline-none hover:bg-fill-ghost-hover focus-visible:bg-fill-ghost-hover">
          <span className="flex items-center gap-1.5 text-footnote text-fg-muted">
            <span className="min-w-0 flex-1 truncate">{site}</span>
            <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
          </span>
          <span className="line-clamp-2 font-medium text-fg [overflow-wrap:anywhere]">{page?.title ?? (label !== site ? label : href.replace(/^https?:\/\/(www\.)?/, ''))}</span>
          {page?.snippet && <span className="line-clamp-3 text-footnote text-fg-secondary">{page.snippet}</span>}
        </button>
      </PopoverContent>
    </Popover>
  );
}
