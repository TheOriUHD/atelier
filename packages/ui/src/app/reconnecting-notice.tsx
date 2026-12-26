import { Spinner } from '../components/ui/index.ts';
import { useReconnecting } from '../lib/link-status.ts';
import { serverUpdating } from '../lib/server-updating.ts';

/**
 * One quiet line while the connection is away. It floats under the header, over the page, so nothing moves when it comes
 * and goes, and it takes no clicks. While the server installs an update, the notice that said so stands instead.
 */
export function ReconnectingNotice() {
  const reconnecting = useReconnecting();
  if (!reconnecting || serverUpdating()) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+var(--at-layout-header-height)+4px)] z-(--at-layout-z-toast) flex justify-center px-4">
      <p role="status" className="flex h-7 items-center gap-2 rounded-full bg-popover px-3 text-footnote text-fg-secondary shadow-popover">
        <Spinner size="sm" className="text-fg-muted" />
        Reconnecting…
      </p>
    </div>
  );
}
