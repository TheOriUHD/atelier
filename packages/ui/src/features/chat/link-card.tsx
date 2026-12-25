/**
 * The card of a link to a well-known site: a repository with its stars and language, a video with its picture, an
 * article with its first lines. What it says comes from the backend (`links.card`), asked for once the person points at
 * the link; until then, and when it can't be had, the card shows what the address and the conversation tell.
 */
import { useEffect, useState } from 'react';
import { ArrowUpRight, CircleDot, Clock, Download, Eye, GitFork, Heart, MessageSquare, Scale, Star, Tag, ThumbsUp, User, type LucideIcon } from 'lucide-react';
import { linkTarget, type LinkCard, type LinkFact, type LinkSite } from '@atelier/protocol';
import { cn } from '../../components/ui/index.ts';
import { rpc } from '../../lib/rpc.ts';
import { useSourcePage } from './session-sources.tsx';
import { siteOf } from './source-link.ts';

const SITE_NAMES: Record<LinkSite, string> = {
  github: 'GitHub',
  npm: 'npm',
  pypi: 'PyPI',
  huggingface: 'Hugging Face',
  youtube: 'YouTube',
  wikipedia: 'Wikipedia',
  stackoverflow: 'Stack Overflow',
  arxiv: 'arXiv',
  hackernews: 'Hacker News',
  steam: 'Steam',
  appstore: 'App Store',
};

/** A letter on the site's colour, for the sites whose sign isn't drawn below. */
const TILES: Partial<Record<LinkSite, { letter: string; className: string }>> = {
  npm: { letter: 'n', className: 'bg-[#cb3837] text-white' },
  pypi: { letter: 'Py', className: 'bg-[#3775a9] text-white' },
  huggingface: { letter: 'HF', className: 'bg-[#ffd21e] text-black' },
  wikipedia: { letter: 'W', className: 'bg-white text-black font-serif' },
  arxiv: { letter: 'χ', className: 'bg-[#b31b1b] text-white font-serif' },
  hackernews: { letter: 'Y', className: 'bg-[#ff6600] text-white' },
  steam: { letter: 'S', className: 'bg-[#1b2838] text-white' },
  appstore: { letter: 'A', className: 'bg-[#0d84ff] text-white' },
};

export function SiteMark({ site, className }: { site: LinkSite; className?: string }) {
  if (site === 'github')
    return (
      <svg viewBox="0 0 24 24" aria-hidden className={cn('size-3.5 shrink-0', className)}>
        <path
          fill="currentColor"
          d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
        />
      </svg>
    );
  if (site === 'youtube')
    return (
      <svg viewBox="0 0 24 24" aria-hidden className={cn('size-3.5 shrink-0', className)}>
        <rect x="1" y="4" width="22" height="16" rx="4.5" fill="#ff0033" />
        <path d="M10 8.7v6.6l5.6-3.3z" fill="#fff" />
      </svg>
    );
  if (site === 'stackoverflow')
    return (
      <svg viewBox="0 0 24 24" aria-hidden className={cn('size-3.5 shrink-0', className)} fill="none" strokeWidth="2.2">
        <path d="M4 14.5V22h15v-7.5" stroke="#9a9c9f" />
        <path d="M7.2 18.4h8.6M7.4 14.4l8.4 1M8.6 10.2l7.9 2.9M11.3 6l6.8 5M15.6 2.4l4.7 7" stroke="#f48024" />
      </svg>
    );
  const tile = TILES[site]!;
  return (
    <span aria-hidden className={cn('inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3.5px] font-bold leading-none', tile.letter.length > 1 ? 'text-[7.5px]' : 'text-[10px]', tile.className, className)}>
      {tile.letter}
    </span>
  );
}

const FACT_ICONS: Record<Exclude<LinkFact, 'language'>, LucideIcon> = {
  star: Star,
  fork: GitFork,
  issue: CircleDot,
  license: Scale,
  updated: Clock,
  download: Download,
  like: Heart,
  view: Eye,
  answer: MessageSquare,
  comment: MessageSquare,
  score: ThumbsUp,
  person: User,
  price: Tag,
  version: Tag,
  tag: Tag,
};

/** The colours GitHub gives the common languages. */
const LANGUAGES: Record<string, string> = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572a5', Rust: '#dea584', Go: '#00add8', C: '#888888', 'C++': '#f34b7d', 'C#': '#178600', Java: '#b07219', Kotlin: '#a97bff',
  Swift: '#f05138', Ruby: '#701516', PHP: '#4f5d95', Shell: '#89e051', HTML: '#e34c26', CSS: '#663399', Lua: '#4747b3', Dart: '#00b4ab', Zig: '#ec915c', Elixir: '#6e4a7e', Haskell: '#5e5086',
  Vue: '#41b883', Svelte: '#ff3e00', 'Jupyter Notebook': '#da5b0b', 'Objective-C': '#438eff', Scala: '#c22d40', R: '#198ce7', Nix: '#7e7eff', Assembly: '#6e4c13',
};

const TONES = { good: 'bg-[#1f883d]', done: 'bg-[#8250df]', bad: 'bg-[#cf222e]', muted: 'bg-[#59636e]' };

/** Cards already asked for, for every link of the page. */
const cards = new Map<string, Promise<LinkCard | null>>();
function cardOf(href: string): Promise<LinkCard | null> {
  let found = cards.get(href);
  if (!found) {
    found = rpc().call('links.card', { url: href }).then((r) => r.card);
    if (cards.size > 300) cards.clear();
    cards.set(href, found);
    // One that failed is asked for again next time (an older server, no connection, a site's limit).
    found.then((c) => c || cards.delete(href), () => cards.delete(href));
  }
  return found;
}

/** The card of a page, or null once it is clear that there is none; undefined while it is looked up. */
function useCard(href: string): LinkCard | null | undefined {
  const known = !!linkTarget(href);
  const [card, setCard] = useState<LinkCard | null | undefined>(known ? undefined : null);
  useEffect(() => {
    if (!known) return;
    let live = true;
    cardOf(href).then((c) => live && setCard(c), () => live && setCard(null));
    return () => {
      live = false;
    };
  }, [href, known]);
  return card;
}

/** An address as a title, when nothing better is known: "openiv.com/news", not the bare site. */
const readable = (href: string) => {
  try {
    return decodeURI(href).replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '');
  } catch {
    return href;
  }
};

/** What a link's popup holds: one press of it opens the page. `label` is the link's own words. */
export function LinkCardBody({ href, label, open }: { href: string; label: string; open: () => void }) {
  const target = linkTarget(href);
  const page = useSourcePage(href);
  const card = useCard(href);
  const site = siteOf(href) ?? href;
  const bare = !label || label.toLowerCase() === site || site.split('.').includes(label.toLowerCase().replace(/\s+/g, ''));
  const title = card?.title ?? page?.title ?? (target && target.name !== SITE_NAMES[target.site] ? target.name : bare ? readable(href) : label);
  const text = card?.text ?? page?.snippet;
  const wide = card?.picture?.shape === 'wide' ? card.picture.src : null;
  return (
    <button type="button" onClick={open} data-link-card={target?.site ?? ''} className="flex w-full flex-col overflow-hidden rounded-2xl text-left outline-none hover:bg-fill-ghost-hover focus-visible:bg-fill-ghost-hover">
      {wide && <img src={wide} alt="" className="aspect-video w-full object-cover" />}
      <span className="flex w-full flex-col gap-2 px-4 py-3">
        <span className="flex items-center gap-1.5 text-footnote text-fg-muted">
          {target && <SiteMark site={target.site} />}
          <span className="min-w-0 flex-1 truncate">{target ? SITE_NAMES[target.site] : site}</span>
          {card?.state && <span className={cn('rounded-full px-2 py-0.5 text-caption font-medium text-white', TONES[card.state.tone])}>{card.state.text}</span>}
          <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
        </span>
        <span className="flex items-center gap-2.5">
          {card?.picture && !wide && <img src={card.picture.src} alt="" className={cn('size-9 shrink-0 object-cover', card.picture.shape === 'avatar' ? 'rounded-full' : 'rounded-lg')} />}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="line-clamp-2 font-medium text-fg [overflow-wrap:anywhere]">{title}</span>
            {card?.by && <span className="truncate text-footnote text-fg-muted">{card.by}</span>}
          </span>
        </span>
        {text && <span className="line-clamp-3 text-footnote text-fg-secondary">{text}</span>}
        {card === undefined && (
          <span aria-label="Looking it up" className="flex gap-2 py-0.5">
            <span className="h-3 w-14 animate-pulse rounded bg-skeleton motion-reduce:animate-none" />
            <span className="h-3 w-20 animate-pulse rounded bg-skeleton motion-reduce:animate-none" />
          </span>
        )}
        {!!card?.facts.length && (
          <span className="flex flex-wrap gap-x-3 gap-y-1 text-footnote text-fg-muted">
            {card.facts.map((fact) => {
              const Icon = fact.kind === 'language' ? null : FACT_ICONS[fact.kind];
              return (
                <span key={`${fact.kind} ${fact.text}`} className="inline-flex items-center gap-1 whitespace-nowrap">
                  {Icon ? <Icon aria-hidden className="size-3.5" /> : <span aria-hidden className="size-2.5 rounded-full bg-fg-muted" style={{ background: LANGUAGES[fact.text] }} />}
                  {fact.text}
                </span>
              );
            })}
          </span>
        )}
      </span>
    </button>
  );
}
