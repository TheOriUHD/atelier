/** What the cards have in common: the quiet frame, the heading, links that leave the app. */
import type { ReactNode } from 'react';
import { cn } from '../../../components/ui/index.ts';
import { openExternal } from '../../../lib/platform.ts';

export function Card({ label, title, className, children }: { label: string; title?: string | undefined; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title ?? label} data-no-quote className={cn('@container/card w-full min-w-0 overflow-hidden rounded-2xl bg-surface text-body text-fg inset-ring inset-ring-line', className)}>
      {title && <h4 className="px-4 pt-3.5 text-body font-medium">{title}</h4>}
      {children}
    </section>
  );
}

export function WebLink({ href, className, children, label }: { href: string; className?: string; children: ReactNode; label?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={label}
      onClick={(e) => {
        e.preventDefault();
        openExternal(href);
      }}
      className={cn('outline-none focus-ring', className)}
    >
      {children}
    </a>
  );
}
