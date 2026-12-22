/** Pictures: a row of photos for each thing, tiles when there is one each, or two laid over each other with a slider. */
import { useState } from 'react';
import { MoveHorizontal } from 'lucide-react';
import type { ShownOf, ShownPhoto } from '@atelier/protocol';
import { Lightbox, cn, useImageMenu } from '../../../components/ui/index.ts';
import { blobUrl } from '../../../lib/platform.ts';
import { WebLink } from './frame.tsx';

type Shown = ShownOf<'pictures'>;

export function Pictures({ shown }: { shown: Shown }) {
  const [open, setOpen] = useState<number | null>(null);
  if (shown.compare && shown.rows.length === 2) return <Compare shown={shown} />;
  const all = shown.rows.flatMap((row) => row.photos.map((photo) => ({ src: blobUrl(photo.blob), alt: photo.title ?? row.name })));
  const single = shown.rows.every((row) => row.photos.length === 1);
  // Every row in the same columns: a lone photo stretched over the whole width would show only its middle.
  const across = Math.max(...shown.rows.map((row) => row.photos.length));
  const starts = shown.rows.map((_, i) => shown.rows.slice(0, i).reduce((n, r) => n + r.photos.length, 0));
  return (
    <section aria-label={shown.title ?? 'Pictures'} className="@container/card w-full min-w-0 text-body">
      {shown.title && <h4 className="mb-2 font-medium text-fg">{shown.title}</h4>}
      <div className={single && shown.rows.length > 1 ? cn('grid gap-3', shown.rows.length === 2 || shown.rows.length === 4 ? 'grid-cols-2' : 'grid-cols-2 @md/card:grid-cols-3') : 'flex flex-col gap-4'}>
        {shown.rows.map((row, i) => (
          <figure key={i} className={cn('m-0 min-w-0', single ? 'flex flex-col' : 'flex flex-col-reverse')}>
            <div className={cn('grid gap-1 overflow-hidden rounded-xl', across === 1 ? 'grid-cols-1' : across === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
              {row.photos.map((photo, j) => (
                <Photo key={photo.blob} photo={photo} alt={photo.title ?? row.name} alone={single && shown.rows.length === 1} onOpen={() => setOpen(starts[i]! + j)} />
              ))}
            </div>
            <figcaption className={cn('min-w-0', single ? 'pt-1.5' : 'pb-1.5')}>
              <span className="font-medium text-fg">{row.name}</span>
              {row.note && <span className={cn('text-fg-secondary', single ? 'block text-footnote' : 'ml-2')}>{row.note}</span>}
            </figcaption>
          </figure>
        ))}
      </div>
      <Lightbox images={all} index={open} onIndexChange={setOpen} />
    </section>
  );
}

function Photo({ photo, alt, alone, onOpen }: { photo: ShownPhoto; alt: string; alone: boolean; onOpen(): void }) {
  const menu = useImageMenu();
  const image = { src: blobUrl(photo.blob), alt };
  return (
    <div className="group/photo relative min-w-0 overflow-hidden bg-fill-ghost-hover last:rounded-r-xl">
      <button type="button" aria-label={`Open picture: ${alt}`} onClick={onOpen} onContextMenu={(e) => menu.onContextMenu(image, e)} onKeyDown={(e) => menu.onKeyDown(image, e)} className="block w-full cursor-zoom-in outline-none focus-ring">
        <img src={image.src} alt={alt} loading="lazy" className={cn('block w-full', alone ? 'max-h-96 object-contain' : 'h-40 object-cover @lg/card:h-44')} />
      </button>
      {photo.url && photo.site && (
        <WebLink href={photo.url} label={`Page this picture is on: ${photo.site}`} className="absolute right-1.5 bottom-1.5 max-w-[calc(100%-12px)] truncate rounded-md bg-[rgb(0_0_0/0.6)] px-1.5 py-0.5 text-caption text-[#fff] opacity-80 hover:opacity-100">
          {photo.site}
        </WebLink>
      )}
      {menu.menu}
    </div>
  );
}

/** Two pictures of the same thing, the second uncovered by a slider. */
function Compare({ shown }: { shown: Shown }) {
  const [at, setAt] = useState(50);
  const [before, after] = shown.rows as [Shown['rows'][number], Shown['rows'][number]];
  const label = 'pointer-events-none absolute top-2.5 rounded-md bg-[rgb(0_0_0/0.6)] px-2 py-0.5 text-footnote text-[#fff]';
  return (
    <figure className="m-0 w-full">
      <div className="relative overflow-hidden rounded-2xl bg-fill-ghost-hover select-none has-focus-visible:ring-2 has-focus-visible:ring-focus-ring">
        <img src={blobUrl(before.photos[0]!.blob)} alt={before.name} className="block max-h-[60vh] w-full object-cover" />
        <img src={blobUrl(after.photos[0]!.blob)} alt={after.name} className="absolute inset-0 size-full object-cover" style={{ clipPath: `inset(0 0 0 ${at}%)` }} />
        <span className={cn(label, 'left-2.5', at < 18 && 'opacity-0')}>{before.name}</span>
        <span className={cn(label, 'right-2.5', at > 82 && 'opacity-0')}>{after.name}</span>
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[#fff] shadow-sm" style={{ left: `${at}%` }}>
          <span className="absolute top-1/2 left-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-[#fff] text-[#000] shadow-md">
            <MoveHorizontal className="size-4" />
          </span>
        </span>
        <input type="range" min={0} max={100} step={0.5} value={at} onChange={(e) => setAt(Number(e.target.value))} aria-label={`Compare ${before.name} and ${after.name}`} className="absolute inset-0 size-full cursor-ew-resize opacity-0" />
      </div>
      {(shown.title ?? before.note ?? after.note) && <figcaption className="pt-1.5 text-footnote text-fg-secondary">{shown.title ?? [before.note, after.note].filter(Boolean).join(' · ')}</figcaption>}
    </figure>
  );
}
