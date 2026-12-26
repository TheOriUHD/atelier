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
  // A row for what at least two have to compare; what only one has stands under its own column, not as a row of dashes.
  const has = (label: string) => shown.items.filter((i) => i.facts.some((f) => f.label === label)).length;
  const labels = [...new Set(shown.items.flatMap((i) => i.facts.map((f) => f.label)))].filter((l) => shown.items.length === 1 || has(l) > 1);
  const photos = shown.items.flatMap((i) => (i.photo ? [{ src: blobUrl(i.photo.blob), alt: i.name }] : []));
  // Rows of every column line up: photo, name, price, one per fact, note, link.
  const rows = 5 + labels.length;
  return (
    <Card label="Products" title={shown.title}>
      <ul className="m-0 grid list-none snap-x overflow-x-auto p-0" style={{ gridTemplateColumns: `repeat(${shown.items.length}, minmax(min(172px, 72cqw), 1fr))`, gridTemplateRows: `repeat(${rows}, auto)` }}>
        {shown.items.map((item, i) => {
          const site = siteOf(item.url);
          const own = item.facts.filter((f) => !labels.includes(f.label));
          return (
            // One column that may be narrower than its content: a long shop name is cut, and never reaches into the next product.
            <li key={i} className="grid min-w-0 snap-start border-line px-4 pt-4 pb-3.5 not-first:border-l" style={{ gridRow: `span ${rows}`, gridTemplateRows: 'subgrid', gridTemplateColumns: 'minmax(0, 1fr)' }}>
              <div className="relative mb-3 grid h-36 place-items-center overflow-hidden rounded-xl bg-[#fff]">
                {item.photo ? (
                  <button type="button" aria-label={`Open picture: ${item.name}`} onClick={() => setOpen(photos.findIndex((p) => p.src === blobUrl(item.photo!.blob)))} className="absolute inset-0 cursor-zoom-in outline-none focus-ring">
                    <img src={blobUrl(item.photo.blob)} alt={item.name} loading="lazy" className="absolute inset-0 size-full object-contain p-2" />
                  </button>
                ) : (
                  <ShoppingBag aria-hidden="true" className="size-7 text-[rgb(0_0_0/0.25)]" />
                )}
                {item.badge && <span className="pointer-events-none absolute top-2 left-2 max-w-[calc(100%-1rem)] rounded-[10px] text-balance bg-[rgb(0_0_0/0.75)] px-2 py-0.5 text-caption font-medium text-[#fff]">{item.badge}</span>}
              </div>
              <h5 className="line-clamp-3 text-body break-words font-medium text-fg">{item.name}</h5>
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
              <div className="text-footnote break-words text-fg-secondary">
                {(own.length > 0 || item.note) && (
                  <div className="border-t border-line-subtle pt-2">
                    {own.map((f) => (
                      <p key={f.label} className="m-0">
                        <span className="text-fg-muted">{f.label}:</span> {f.value}
                      </p>
                    ))}
                    {item.note && <p className="m-0">{item.note}</p>}
                  </div>
                )}
              </div>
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
