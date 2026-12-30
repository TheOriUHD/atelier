import { createContext, useContext, useEffect, useRef } from 'react';
import { Atom, FileCode2, FileText, Globe, Image, LayoutGrid, Workflow, type LucideIcon } from 'lucide-react';
import { artifactIdForPath, type ArtifactSummary, type ArtifactType, type ToolCallPart } from '@atelier/protocol';
import { Icon, ThinkingDots, cn } from '../../components/ui/index.ts';
import { useUi } from '../../lib/ui-store.ts';
import { partialField } from '../../lib/partial-json.ts';
import { isNarrow } from '../../lib/narrow.ts';

/** Each artifact type's name and glyph (cards here and on the Artifacts page). */
export const ARTIFACT_TYPES: Record<ArtifactType, { label: string; icon: LucideIcon }> = {
  html: { label: 'HTML', icon: Globe },
  react: { label: 'React', icon: Atom },
  svg: { label: 'SVG', icon: Image },
  mermaid: { label: 'Diagram', icon: Workflow },
  markdown: { label: 'Document', icon: FileText },
  code: { label: 'Code', icon: FileCode2 },
  widget: { label: 'Widget', icon: LayoutGrid },
};

/** A kind's name and glyph; one this build doesn't know (kept by a newer server) goes as code. */
export const artifactKind = (type: ArtifactType | undefined) => ARTIFACT_TYPES[type ?? 'code'] ?? ARTIFACT_TYPES.code;

/** Where a page shows artifacts in a pane of its own (Code): the one it shows, if open, and how to show or hide one. */
export const ArtifactPaneContext = createContext<{ shown: string | null; toggle(artifactId: string): void } | null>(null);

/**
 * An artifact made while the person watches opens beside the conversation once it is finished; while it is written the
 * card says so, and the half-written source stays out of view. Only for calls seen writing here, not for ones loaded
 * already done; not on narrow screens, where the panel would cover the conversation; and not while this chat has another
 * artifact open.
 */
function useOpenWhenDone({ sessionId, liveKey, status, artifactId }: {
  sessionId: string;
  liveKey: string | undefined;
  status: 'writing' | 'done' | 'failed';
  artifactId: string | undefined;
}) {
  const sawWriting = useRef(false);
  useEffect(() => {
    if (!liveKey) return;
    if (status === 'writing') {
      sawWriting.current = true;
      return;
    }
    if (!sawWriting.current || (status === 'done' && !artifactId)) return;
    sawWriting.current = false;
    const ui = useUi.getState();
    // Another artifact open in this chat stays; one left open in another chat doesn't count.
    if (status === 'done' && artifactId && !isNarrow() && ui.artifact?.sessionId !== sessionId) ui.openArtifact(sessionId, artifactId);
  }, [liveKey, status, artifactId, sessionId]);
}

/**
 * Transcript card for an `artifact` tool call (design/components.md › ArtifactCard). The whole card
 * toggles the artifact panel; while the call is still running it shows "Writing…".
 */
export function ArtifactCard({
  sessionId,
  call,
  artifacts,
  status,
  partialInput,
  liveKey,
  version,
}: {
  sessionId: string;
  call: ToolCallPart;
  artifacts: Record<string, ArtifactSummary>;
  status: 'writing' | 'done' | 'failed';
  /** Tool-input JSON received so far, while the call streams. */
  partialInput: string | undefined;
  /** The call's key in the live transcript: names it to the panel that shows it while it is written. */
  liveKey?: string;
  /** The version this call left, from its result: an earlier reply's card keeps its own number after later edits. */
  version?: number;
}) {
  const input = (call.input ?? {}) as { identifier?: string; title?: string; type?: ArtifactType; file_path?: string };
  // Code's calls name a file, whose path is the artifact's identifier.
  const file = input.file_path ?? partialField(partialInput, 'file_path');
  const identifier = input.identifier ?? partialField(partialInput, 'identifier') ?? (file && artifactIdForPath(file));
  const artifact = Object.values(artifacts).find((a) => a.identifier === identifier);
  const pane = useContext(ArtifactPaneContext);
  const inPanel = useUi((s) => !!artifact && s.artifact?.sessionId === sessionId && s.artifact.artifactId === artifact.id);
  const open = pane ? !!artifact && pane.shown === artifact.id : inPanel;
  const openArtifact = useUi((s) => s.openArtifact);
  const closeArtifact = useUi((s) => s.closeArtifact);
  const toggle = (id: string) => (pane ? pane.toggle(id) : open ? closeArtifact() : openArtifact(sessionId, id));
  const title = artifact?.title ?? input.title ?? partialField(partialInput, 'title') ?? file?.split('/').at(-1) ?? 'Artifact';
  const type = artifactKind(artifact?.type ?? input.type);
  useOpenWhenDone({ sessionId, liveKey: pane ? undefined : liveKey, status, artifactId: artifact?.id });
  // While it is written: how far it got, so the card shows the work moving without the raw source. Lines, or the size
  // for a page some models write as one long line.
  const written = status === 'writing' ? (partialField(partialInput, 'content') ?? '') : '';
  const lineCount = written.split('\n').length;
  const progress = !written ? null : lineCount > 5 ? `${lineCount} lines` : `${Math.max(1, Math.round(written.length / 1000))} KB`;

  return (
    <button
      type="button"
      aria-expanded={artifact ? open : undefined}
      disabled={!artifact}
      onClick={() => artifact && toggle(artifact.id)}
      className={cn(
        'flex w-full items-center gap-5 overflow-hidden rounded-2xl border-[0.5px] border-line-strong bg-fill-secondary pt-1.5 pr-4 pb-2 pl-5 text-left shadow-field-drop outline-none focus-ring',
        'transition-[background-color,border-color,box-shadow] duration-(--at-duration-base) ease-out',
        'enabled:hover:border-line-stronger enabled:hover:bg-fill-secondary-hover enabled:hover:shadow-sm',
      )}
    >
      <span className="flex size-14 shrink-0 translate-y-2.5 items-center justify-center rounded-t-lg bg-raised text-fg-muted inset-ring inset-ring-line">
        <Icon icon={type.icon} size="lg" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px]/5 text-fg">{title}</span>
        <span className="flex items-center gap-1.5 text-caption text-fg-muted">
          {status === 'writing' ? (
            <>
              <ThinkingDots />
              {progress ? `Writing · ${progress}` : 'Writing…'}
            </>
          ) : status === 'failed' ? (
            <span className="text-danger-text">Failed</span>
          ) : (
            artifact && `${type.label}${artifact.versions > 1 ? ` · v${version ?? artifact.version}` : ''}`
          )}
        </span>
      </span>
      {artifact && (
        <span className="flex h-8 shrink-0 items-center rounded-lg bg-fill-secondary px-3 text-body text-fg inset-ring inset-ring-fill-secondary-ring">
          {open ? 'Hide' : 'Open'}
        </span>
      )}
    </button>
  );
}

/** The version an `artifact` call's result reports ("… (version 3)."), if it reports one. */
export function artifactVersionOf(result: { content?: ReadonlyArray<{ type: string; text?: string }> } | undefined): number | undefined {
  const text = result?.content?.find((c) => c.type === 'text')?.text;
  const n = text?.match(/\(version (\d+)\)\.?\s*$/m)?.[1];
  return n ? Number(n) : undefined;
}
