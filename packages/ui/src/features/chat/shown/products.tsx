/** Products side by side: photo, price, the facts that differ on the same line in every column, and the shop's page. */
import { useState } from 'react';
import { ArrowUpRight, ShoppingBag } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { Lightbox } from '../../../components/ui/index.ts';
import { blobUrl } from '../../../lib/platform.ts';
import { siteOf } from '../source-link.ts';
import { Card, WebLink } from './frame.tsx';

export function Products({ shown }: { shown: ShownOf<'products'> }) {
  const [open, setOpen] = useState<number | null>(null);
  const labels = [...new Set(shown.items.flatMap((i) => i.facts.map((f) => f.label)))];
  const photos = shown.items.flatMap((i) => (i.photo ? [{ src: blobUrl(i.photo.blob), alt: i.name }] : []));
  // Rows of every column line up: photo, name, price, one per fact, note, link.
  const rows = 5 + labels.length;
  return (
    <Card label="Products" title={shown.title}>
      <ul className="m-0 grid list-none snap-x overflow-x-auto p-0" style={{ gridTemplateColumns: `repeat(${shown.items.length}, minmax(min(172px, 72cqw), 1fr))`, gridTemplateRows: `repeat(${rows}, auto)` }}>
        {shown.items.map((item, i) => {
          const site = siteOf(item.url);
          return (
            <li key={i} className="grid min-w-0 snap-start border-line px-4 pt-4 pb-3.5 not-first:border-l" style={{ gridRow: `span ${rows}`, gridTemplateRows: 'subgrid' }}>
              <div className="relative mb-3 grid h-36 place-items-center overflow-hidden rounded-xl bg-[#fff]">
                {item.photo ? (
                  <button type="button" aria-label={`Open picture: ${item.name}`} onClick={() => setOpen(photos.findIndex((p) => p.src === blobUrl(item.photo!.blob)))} className="absolute inset-0 cursor-zoom-in outline-none focus-ring">
                    <img src={blobUrl(item.photo.blob)} alt={item.name} loading="lazy" className="absolute inset-0 size-full object-contain p-2" />
                  </button>
                ) : (
                  <ShoppingBag aria-hidden="true" className="size-7 text-[rgb(0_0_0/0.25)]" />
                )}
                {item.badge && <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-[rgb(0_0_0/0.75)] px-2 py-0.5 text-caption font-medium text-[#fff]">{item.badge}</span>}
              </div>
              <h5 className="line-clamp-3 text-body font-medium text-fg">{item.name}</h5>
              <p className="mt-0.5 mb-2">
                {item.price && <span className="text-title font-medium tabular-nums">{item.price}</span>}
              </p>
              {labels.map((label) => {
                const value = item.facts.find((f) => f.label === label)?.value;
                return (
                  <dl key={label} className="m-0 border-t border-line-subtle py-1.5">
                    <dt className="text-footnote text-fg-muted">{label}</dt>
                    <dd className="m-0 text-body break-words">{value ?? <span className="text-fg-muted">–</span>}</dd>
                  </dl>
                );
              })}
              <p className="text-footnote text-fg-secondary">{item.note && <span className="block border-t border-line-subtle pt-2">{item.note}</span>}</p>
              <div className="self-end pt-3">
                {item.url && (
                  <WebLink href={item.url} className="flex h-8 items-center justify-center gap-1 rounded-lg bg-fill-control px-2 text-body text-fg inset-ring inset-ring-line hover:bg-fill-ghost-hover">
                    <span className="truncate">{item.shop ?? site}</span>
                    <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-fg-muted" />
                  </WebLink>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <Lightbox images={photos} index={open} onIndexChange={setOpen} />
    </Card>
  );
}
