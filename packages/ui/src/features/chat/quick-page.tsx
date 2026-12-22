/** The quick question's box (apps/desktop/src/quick-box.ts): one message box in a small window, which becomes the chat. */
import { useEffect, useRef } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { desktop } from '../../lib/platform.ts';
import { useModels } from '../../lib/queries.ts';
import { Composer, FileDropZone, type ComposerHandle } from './composer.tsx';
import { useDefaultModel } from './models.ts';
import { useStartSession } from './start-session.ts';
import { useAttachments } from './use-attachments.ts';

/** Space for the lists that open over the box ("/" and +): the window can't show anything outside itself. */
const WITH_LIST_PX = 460;

/** Above and below the box. */
const PADDING_PX = 28;

export function QuickPage() {
  const attachments = useAttachments();
  const { sending, start } = useStartSession(attachments);
  useModels();
  const model = useDefaultModel('chat');
  const composer = useRef<ComposerHandle>(null);
  const page = useRef<HTMLDivElement>(null);

  // As tall as what is in it.
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    const fit = () => desktop?.quick?.resize(document.querySelector('[role="listbox"],[role="menu"]') ? WITH_LIST_PX : (el.firstElementChild as HTMLElement).offsetHeight + PADDING_PX);
    const sizes = new ResizeObserver(fit);
    for (const child of el.children) sizes.observe(child);
    const lists = new MutationObserver(fit);
    lists.observe(document.body, { childList: true, subtree: true });
    fit();
    return () => {
      sizes.disconnect();
      lists.disconnect();
    };
  }, []);

  return (
    <FileDropZone onFiles={(files) => void attachments.add(files)}>
      <div ref={page} className="app-drag flex flex-1 flex-col justify-end p-4 pb-3">
        <div className="app-no-drag">
          <Composer
            ref={composer}
            variant="reply"
            autoFocus
            attachments={attachments}
            model={model}
            streaming={sending}
            placeholder="Ask anything"
            onSubmit={(text) => {
              if (!model) return;
              void start({ mode: 'chat', model: model.ref }, text).then((result) => {
                if (result === 'updating') composer.current?.append(text);
              });
            }}
            footerEnd={<span className="truncate px-2 text-caption text-fg-muted">{model ? `${model.displayName} · Esc puts this away` : 'Esc puts this away'}</span>}
          />
        </div>
      </div>
    </FileDropZone>
  );
}

/** In the shell of that window: its size, a fresh start, the focus, and Esc. */
export function QuickWindow() {
  const navigate = useNavigate();
  const chat = useRouterState({ select: (s) => s.location.pathname.startsWith('/chat/') });
  useEffect(() => desktop?.quick?.conversation(chat), [chat]);
  useEffect(() => desktop?.quick?.onFresh(() => void navigate({ to: '/quick', replace: true })), [navigate]);
  useEffect(() => desktop?.quick?.onShown(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus()), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Esc in the box of a working chat stops it, as ever; it closes open menus and Find first.
      if (e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"], [role="listbox"], [role="search"]')) return;
      desktop?.quick?.hide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}
