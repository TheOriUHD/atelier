import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Server, TriangleAlert } from 'lucide-react';
import { APP, compareVersions } from '@atelier/protocol';
import { Button, Icon } from '../components/ui/index.ts';
import { desktop } from '../lib/platform.ts';
import { useAccount, useAppInfo, useSettings } from '../lib/queries.ts';
import { useOpenSettings } from './navigation.ts';

const BOX = 'mx-2 mb-2 rounded-lg px-2.5 py-2';

/**
 * Non-admins hear nothing of an older server: they can't update it, and a newer app keeps working with it. Nor do admins
 * whose server updates itself (Update automatically): it installs the new version on its own soon.
 */
/** The build of this page's interface (its main script's name), or null outside a page the server served. */
const pageBuild = (): string | null => {
  if (desktop || typeof document === 'undefined') return null;
  const src = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/main-"]')?.src ?? '';
  return /assets\/(main-[\w-]+)\.js/.exec(src)?.[1] ?? null;
};

/**
 * Drops every saved copy of the site's pages and loads the page again. A plain reload isn't enough: browsers keep
 * another copy for links and bookmarks, which went on showing the old interface after an update.
 */
export async function reloadFresh() {
  await fetch(new URL('api/clear-cache', document.baseURI), { method: 'POST' }).catch(() => {});
  location.reload();
}

/** Whether the server now serves a newer interface than this page runs: asked again when the window is back in view. */
function useInterfaceUpdated(): boolean {
  const own = pageBuild();
  const { data } = useQuery({
    queryKey: ['ui-build'],
    queryFn: async () => ((await (await fetch(new URL('api/ui-build', document.baseURI), { cache: 'no-store' })).json()) as { build: string | null }).build,
    enabled: own !== null,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const updated = own !== null && !!data && data !== own;
  // A tab in the background has nothing on screen to lose: it updates by itself.
  useEffect(() => {
    if (!updated) return;
    const quietly = () => {
      if (document.hidden && sessionStorage.getItem('atelier-reloaded-for') !== data) {
        sessionStorage.setItem('atelier-reloaded-for', data!);
        void reloadFresh();
      }
    };
    quietly();
    document.addEventListener('visibilitychange', quietly);
    return () => document.removeEventListener('visibilitychange', quietly);
  }, [updated, data]);
  return updated;
}

export function VersionNotice() {
  const interfaceUpdated = useInterfaceUpdated();
  const { data: info } = useAppInfo();
  const { account } = useAccount();
  const { settings } = useSettings();
  const openSettings = useOpenSettings();
  if (!info || info.surface !== 'web') return null;
  const order = compareVersions(info.version, APP.version);

  if (interfaceUpdated && order <= 0) {
    return (
      <div role="status" className={`${BOX} flex items-center gap-2 bg-fill-control`}>
        <Icon icon={RefreshCw} className="shrink-0 text-fg-secondary" />
        <span className="min-w-0 flex-1 text-footnote text-fg-secondary">Atelier was updated.</span>
        <Button size="xs" variant="primary" onClick={() => void reloadFresh()}>
          Reload
        </Button>
      </div>
    );
  }

  if (order > 0 && !desktop) {
    return (
      <div role="status" className={`${BOX} flex items-center gap-2 bg-fill-control`}>
        <Icon icon={RefreshCw} className="shrink-0 text-fg-secondary" />
        <span className="min-w-0 flex-1 text-footnote text-fg-secondary">The server was updated to Atelier {info.version}.</span>
        <Button size="xs" variant="primary" onClick={() => void reloadFresh()}>
          Reload
        </Button>
      </div>
    );
  }
  if (order > 0) {
    return (
      <div role="status" className={`${BOX} flex gap-2 bg-warning-subtle text-warning-text`}>
        <Icon icon={TriangleAlert} className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1 text-footnote">
          The server runs Atelier {info.version}, newer than this app. Some features may not work as intended.
        </span>
      </div>
    );
  }
  if (order < 0 && account?.role === 'admin' && settings && !settings.server.autoUpdate) {
    return (
      <div role="status" className={`${BOX} flex gap-2 bg-fill-control`}>
        <Icon icon={Server} className="mt-0.5 shrink-0 text-fg-secondary" />
        <span className="min-w-0 flex-1 text-footnote text-fg-secondary">
          The server runs an older version ({info.version}). Update it in{' '}
          <button
            type="button"
            className="rounded-xs text-interactive-text outline-none focus-ring hover:underline"
            onClick={() => openSettings('server')}
          >
            Settings › Admin › Server
          </button>
          .
        </span>
      </div>
    );
  }
  return null;
}
