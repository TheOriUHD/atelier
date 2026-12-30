/** Artifacts (Chat sidebar): everything the person's chats built, newest first; a card opens its chat with the panel open. */
import { usePageTitle } from '../../lib/page-title.ts';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Shapes } from 'lucide-react';
import type { ArtifactListItem, ArtifactType } from '@atelier/protocol';
import { Button, Icon, Spinner, cn } from '../../components/ui/index.ts';
import { relativeTime } from '../../lib/dates.ts';
import { rpc } from '../../lib/rpc.ts';
import { sessionTitle } from '../../lib/sessions.ts';
import { useResolvedTheme } from '../../lib/theme.ts';
import { useUi } from '../../lib/ui-store.ts';
import { ARTIFACT_TYPES, artifactKind } from '../chat/artifact-card.tsx';
import { PREVIEWABLE } from './artifact-files.ts';
import { ArtifactFrame } from './artifact-frame.tsx';
import { askForWidget } from './artifact-panel.tsx';

const PAGE = 60;

export function ArtifactsPage() {
  usePageTitle('Artifacts');
  const [type, setType] = useState<ArtifactType | null>(null);
  const query = useInfiniteQuery({
    queryKey: ['artifacts', type],
    queryFn: ({ pageParam }) =>
      rpc().call('artifacts.listAll', {
        limit: PAGE,
        ...(pageParam ? { cursor: pageParam } : {}),
        ...(type ? { type } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    staleTime: 0,
  });
  const items = query.data?.pages.flatMap((p) => p.items);

  return (
    <>
      <div className="app-drag h-(--at-layout-header-height) shrink-0" />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
        <div className="@container mx-auto max-w-240">
          <h1 className="mt-1.5 font-serif text-page-title text-fg">Artifacts</h1>
          <div role="group" aria-label="Type" className="mt-6 flex flex-wrap gap-1">
            <Chip pressed={type === null} onClick={() => setType(null)}>
              All
            </Chip>
            {(Object.keys(ARTIFACT_TYPES) as ArtifactType[]).map((t) => (
              <Chip key={t} pressed={type === t} onClick={() => setType(t)}>
                {ARTIFACT_TYPES[t].label}
              </Chip>
            ))}
          </div>
          {!items ? (
            <Spinner className="mx-auto mt-24" />
          ) : items.length === 0 ? (
            type ? (
              <p className="mt-24 text-center text-body text-fg-muted">
                No {ARTIFACT_TYPES[type].label} artifacts yet.
              </p>
            ) : (
              <EmptyState />
            )
          ) : (
            <>
              <ul aria-label="Artifacts" className="mt-6 grid grid-cols-1 gap-4 @xl:grid-cols-2 @3xl:grid-cols-3">
                {items.map((a) => (
                  <li key={a.id}>
                    <ArtifactTile artifact={a} />
                  </li>
                ))}
              </ul>
              {query.hasNextPage && (
                <Button
                  className="mx-auto mt-6 flex"
                  loading={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  Show more
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** Filter chip: 28 tall, r7; the chosen one on the selected fill. */
function Chip({ pressed, onClick, children }: { pressed: boolean; onClick(): void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'h-7 rounded-md px-2 text-body text-fg-secondary outline-none focus-ring hover:bg-fill-ghost-hover hover:text-fg',
        pressed && 'bg-fill-ghost-selected text-fg hover:bg-fill-ghost-selected',
      )}
    >
      {children}
    </button>
  );
}

/** Where an artifact's conversation lives: a Code session's artifact opens in Code, not in the Chat layout. */
export function artifactRoute(artifact: ArtifactListItem) {
  return artifact.sessionMode === 'code' ? '/code/$sessionId' : artifact.sessionMode === 'work' ? '/work/$sessionId' : '/chat/$sessionId';
}

function ArtifactTile({ artifact }: { artifact: ArtifactListItem }) {
  const openArtifact = useUi((s) => s.openArtifact);
  const type = artifactKind(artifact.type);
  return (
    <Link
      to={artifactRoute(artifact)}
      params={{ sessionId: artifact.sessionId }}
      onClick={() => openArtifact(artifact.sessionId, artifact.id)}
      className="group flex flex-col rounded-2xl p-2 outline-none transition-colors duration-(--at-duration-fast) focus-ring hover:bg-fill-ghost-hover"
    >
      <ArtifactThumbnail artifact={artifact} />
      <span className="mt-2.5 flex min-w-0 items-center gap-1.5 px-1 text-body-strong text-fg">
        <Icon icon={type.icon} className="shrink-0 text-fg-muted" aria-label={type.label} />
        <span className="truncate">{artifact.title}</span>
      </span>
      <span className="mt-0.5 truncate px-1 text-caption text-fg-muted">
        {sessionTitle({ title: artifact.sessionTitle, mode: 'chat' })} · {relativeTime(artifact.updatedAt)}
        {artifact.versions > 1 && ` · ${artifact.versions} versions`}
      </span>
    </Link>
  );
}

/**
 * What the artifact looks like: pages and pictures drawn small (inert, so clicks and the keyboard go to the tile), text
 * as its first lines. Loaded once the tile scrolls into view, so a long list doesn't draw sixty pages at once.
 */
export function ArtifactThumbnail({ artifact, className }: { artifact: ArtifactListItem; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = box.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true);
    }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const theme = useResolvedTheme();
  const query = useQuery({
    queryKey: ['artifact', artifact.id, artifact.version],
    queryFn: () => rpc().call('artifacts.get', { id: artifact.id, version: artifact.version }),
    enabled: seen,
    staleTime: Infinity,
  });
  const content = query.data?.content.content;
  const drawn = artifact.type !== 'markdown' && PREVIEWABLE.has(artifact.type);
  return (
    <div
      ref={box}
      aria-hidden
      inert
      className={cn('relative h-[150px] overflow-hidden rounded-xl bg-fill-ghost-hover inset-ring inset-ring-line', className)}
    >
      {content === undefined ? null : drawn ? (
        // Four times the tile's size, shrunk to a quarter: the page lays out as on a wide screen and fills the tile.
        // A widget is small itself: half its size shows the first two.
        <div className={cn('pointer-events-none absolute top-0 left-0 flex origin-top-left', artifact.type === 'widget' ? 'size-[200%] scale-50' : 'size-[400%] scale-25')}>
          <ArtifactFrame type={artifact.type} content={content} theme={theme} {...(artifact.type === 'widget' ? { onAsk: (kind: string, payload: unknown) => (kind === 'ask' ? Promise.reject(new Error('Not asked for a small picture.')) : askForWidget(artifact.id, false, kind, payload)) } : {})} />
        </div>
      ) : (
        <pre
          className={cn(
            'm-0 overflow-hidden px-3.5 pt-3 text-[11px] leading-[1.45] whitespace-pre-wrap text-fg-secondary',
            artifact.type === 'code' ? 'font-mono' : 'font-sans',
          )}
        >
          {content.slice(0, 900)}
        </pre>
      )}
    </div>
  );
}

function EmptyState() {
  const navigate = useNavigate();
  return (
    <div className="mt-12 flex items-center gap-4 rounded-2xl bg-fill-ghost-hover p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-bg text-fg-secondary inset-ring inset-ring-line">
        <Icon icon={Shapes} size="md" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-section-heading text-fg">No artifacts yet</h2>
        <p className="mt-0.5 text-body text-fg-muted">
          When a reply builds something, like a page, a component or a diagram, it’s kept here.
        </p>
      </div>
      <Button variant="primary" size="sm" onClick={() => void navigate({ to: '/' })}>
        New chat
      </Button>
    </div>
  );
}
