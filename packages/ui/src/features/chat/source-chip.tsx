/**
 * Links that show what they lead to. A citation in a reply (source-link.ts) is a small chip after the claim; a link to a
 * page of a well-known site inside a sentence stays text. Pointing at either, or pressing the chip, opens the page's card
 * (link-card.tsx).
 */
import type { ReactNode } from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import { linkTarget } from '@atelier/protocol';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/index.ts';
import { popupCollisionPadding, popupMotionClass, popupSurfaceClass, positionerClass } from '../../components/ui/styles.ts';
import { cn } from '../../components/ui/cn.ts';
import { openExternal } from '../../lib/platform.ts';
import { LinkCardBody, SiteMark } from './link-card.tsx';
import { chipName, siteOf } from './source-link.ts';

export function SourceChip({ href, label }: { href: string; label: string }) {
  const target = linkTarget(href);
  return (
    <Popover>
      <PopoverTrigger openOnHover delay={250} closeDelay={150} data-source="" aria-label={`Source: ${target ? chipName(label, href) : (siteOf(href) ?? href)}`} className="atelier-source-chip">
        {target && <SiteMark site={target.site} className="mr-1 -ml-0.5" />}
        <span className="truncate">{chipName(label, href)}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 p-0">
        <LinkCardBody href={href} label={label} open={() => openExternal(href)} />
      </PopoverContent>
    </Popover>
  );
}

export function LinkWithCard({ href, children }: { href: string; children: ReactNode }) {
  const open = () => openExternal(href);
  return (
    <PreviewCard.Root>
      <PreviewCard.Trigger
        href={href}
        delay={350}
        closeDelay={150}
        onClick={(e) => {
          e.preventDefault();
          open();
        }}
      >
        {children}
      </PreviewCard.Trigger>
      <PreviewCard.Portal>
        <PreviewCard.Positioner side="top" align="start" sideOffset={4} collisionPadding={popupCollisionPadding} className={positionerClass}>
          <PreviewCard.Popup className={cn(popupSurfaceClass, popupMotionClass, 'w-80 p-0')}>
            <LinkCardBody href={href} label="" open={open} />
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}
