/** Videos, each opened at the minute that matters. */
import { Play } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { blobUrl } from '../../../lib/platform.ts';
import { Card, WebLink } from './frame.tsx';

export const minuteOf = (seconds: number): string => {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`;
};

export function Videos({ shown }: { shown: ShownOf<'video'> }) {
  return (
    <Card label="Videos" title={shown.title}>
      <ul className="m-0 flex list-none flex-col p-1.5">
        {shown.items.map((v, i) => (
          <li key={i}>
            <WebLink href={v.start ? `${v.url}&t=${v.start}s` : v.url} label={`Watch ${v.name}${v.start ? ` from ${minuteOf(v.start)}` : ''}`} className="group/video flex items-center gap-3.5 rounded-xl p-2 hover:bg-fill-ghost-hover">
              <span className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-lg bg-fill-ghost-hover @max-sm/card:w-28">
                {v.photo && <img src={blobUrl(v.photo.blob)} alt="" loading="lazy" className="size-full object-cover" />}
                <span className="absolute inset-0 grid place-items-center">
                  <span className="grid size-9 place-items-center rounded-full bg-[rgb(0_0_0/0.65)] text-[#fff] transition-transform duration-(--at-duration-fast) group-hover/video:scale-110 motion-reduce:transition-none">
                    <Play className="ml-0.5 size-4 fill-current" />
                  </span>
                </span>
                {v.start > 0 && <span className="absolute right-1 bottom-1 rounded-md bg-[rgb(0_0_0/0.7)] px-1.5 text-caption text-[#fff] tabular-nums">from {minuteOf(v.start)}</span>}
              </span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-medium">{v.name}</span>
                {v.channel && <span className="block truncate text-footnote text-fg-muted">{v.channel}</span>}
                {(v.note ?? v.chapter) && <span className="mt-0.5 line-clamp-2 text-footnote text-fg-secondary">{v.note ?? v.chapter}</span>}
              </span>
            </WebLink>
          </li>
        ))}
      </ul>
    </Card>
  );
}
