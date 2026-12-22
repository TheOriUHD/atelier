/** A picture with arrows, circles and boxes on it, each with a few words. */
import { useState } from 'react';
import type { ShownOf } from '@atelier/protocol';
import { Lightbox, cn } from '../../../components/ui/index.ts';
import { blobUrl } from '../../../lib/platform.ts';

type Mark = ShownOf<'markup'>['marks'][number];

/** Orange with a white edge: seen on light and dark screenshots alike. */
const EDGE = '[filter:drop-shadow(0_0_1.5px_#fff)_drop-shadow(0_1px_3px_rgb(0_0_0/0.45))]';

export function Markup({ shown }: { shown: ShownOf<'markup'> }) {
  const [open, setOpen] = useState<number | null>(null);
  const [lit, setLit] = useState<number | null>(null);
  const src = blobUrl(shown.photo.blob);
  const alt = shown.title ?? shown.marks.map((m) => m.label).join(', ');
  const listed = shown.marks.length > 1;
  return (
    <figure className="@container/card m-0 w-full min-w-0 text-body">
      {/* The picture keeps its shape, so the marks sit where they were put. */}
      <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-2xl inset-ring inset-ring-line">
        <button type="button" aria-label="Open the picture" onClick={() => setOpen(0)} className="block cursor-zoom-in outline-none focus-ring">
          <img src={src} alt={alt} className="block max-h-[70vh] max-w-full" />
        </button>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          {shown.marks.map((m, i) => (
            <MarkOn key={i} mark={m} number={listed ? i + 1 : null} dim={lit !== null && lit !== i} />
          ))}
        </div>
      </div>
      {listed ? (
        <ol className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 pt-2">
          {shown.marks.map((m, i) => (
            <li key={i} onPointerEnter={() => setLit(i)} onPointerLeave={() => setLit(null)} className="flex items-center gap-1.5">
              <span className="grid size-5 place-items-center rounded-full bg-[#ea580c] text-caption font-medium text-[#fff]">{i + 1}</span>
              {m.label}
            </li>
          ))}
        </ol>
      ) : (
        shown.title && <figcaption className="pt-1.5 text-footnote text-fg-secondary">{shown.title}</figcaption>
      )}
      <Lightbox images={[{ src, alt }]} index={open} onIndexChange={setOpen} />
    </figure>
  );
}

function MarkOn({ mark, number, dim }: { mark: Mark; number: number | null; dim: boolean }) {
  // An arrow comes from the middle of the picture's roomier side; words go where there is space for them.
  const [right, below] = [mark.x < 50, mark.y < 50];
  const tag = number === null ? mark.label : String(number);
  const pill = cn('absolute rounded-full bg-[#ea580c] text-footnote font-medium whitespace-nowrap text-[#fff] shadow-md', number === null ? 'px-2 py-0.5' : 'grid size-5 place-items-center text-caption');
  const fade = cn('transition-opacity duration-(--at-duration-fast)', dim && 'opacity-25');
  if (mark.shape === 'arrow')
    return (
      <div className={cn('absolute size-0', fade)} style={{ left: `${mark.x}%`, top: `${mark.y}%` }}>
        <svg viewBox="0 0 60 60" className={cn('absolute size-15', EDGE, right ? '-left-1.5' : '-right-1.5 -scale-x-100', below ? '-top-1.5' : cn('-bottom-1.5', right ? '-scale-y-100' : '-scale-100'))}>
          <path d="M54 54 6 6M6 24V6h18" fill="none" stroke="#ea580c" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className={pill} style={{ [right ? 'left' : 'right']: 50, [below ? 'top' : 'bottom']: 52 }}>
          {tag}
        </span>
      </div>
    );
  return (
    <div className={cn('absolute -translate-x-1/2 -translate-y-1/2', fade)} style={{ left: `${mark.x}%`, top: `${mark.y}%`, width: `${mark.w}%`, height: `${mark.h}%` }}>
      <span className={cn('absolute inset-0 border-[3px] border-[#ea580c]', EDGE, mark.shape === 'circle' ? 'rounded-[50%]' : 'rounded-md')} />
      <span className={cn(pill, right ? 'left-0' : 'right-0', below ? 'top-full mt-1.5' : 'bottom-full mb-1.5')}>{tag}</span>
    </div>
  );
}
