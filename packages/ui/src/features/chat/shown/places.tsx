/** Places on a map, numbered as in the list beside it. */
import { useState } from 'react';
import { ArrowUpRight, Navigation } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { cn } from '../../../components/ui/index.ts';
import { siteOf } from '../source-link.ts';
import { Card, WebLink } from './frame.tsx';
import { MapView } from './map-view.tsx';

export function Places({ shown }: { shown: ShownOf<'places'> }) {
  const [chosen, setChosen] = useState<number | null>(null);
  return (
    <Card label="Map" title={shown.title} className={shown.title ? '[&>h4]:pb-3' : ''}>
      <div className="flex flex-col @xl/card:h-80 @xl/card:flex-row">
        <MapView spots={shown.items} chosen={chosen} onChoose={setChosen} className="h-64 shrink-0 @xl/card:h-full @xl/card:flex-1" />
        <ol className="m-0 flex min-h-0 list-none flex-col overflow-y-auto p-1.5 @xl/card:w-64 @xl/card:shrink-0 @xl/card:border-l @xl/card:border-line">
          {shown.items.map((item, i) => (
            <li key={i} className={cn('group/place relative rounded-xl', chosen === i && 'bg-fill-ghost-hover')}>
              <button type="button" aria-pressed={chosen === i} onClick={() => setChosen(i)} className="flex w-full gap-2.5 rounded-xl px-2 py-2 pr-9 text-left outline-none hover:bg-fill-ghost-hover focus-ring">
                <span aria-hidden="true" className="w-4 shrink-0 text-right text-fg-muted tabular-nums">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block font-medium">{item.name}</span>
                  {item.note && <span className="block text-footnote text-fg-secondary">{item.note}</span>}
                  {item.address && <span className="block truncate text-footnote text-fg-muted">{item.address}</span>}
                </span>
              </button>
              <span className="absolute top-2 right-2 flex flex-col gap-1.5 text-fg-muted">
                <WebLink href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([item.name, item.address].filter(Boolean).join(', '))}`} label={`Directions to ${item.name}`} className="rounded-sm hover:text-fg">
                  <Navigation className="size-3.5" />
                </WebLink>
                {item.url && (
                  <WebLink href={item.url} label={`Website: ${siteOf(item.url)}`} className="rounded-sm hover:text-fg">
                    <ArrowUpRight className="size-3.5" />
                  </WebLink>
                )}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
