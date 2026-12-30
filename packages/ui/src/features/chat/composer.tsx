import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { ArrowUp, Bot, CircleAlert, CornerDownLeft, FileText, Mic, Paperclip, Square, Telescope, TriangleAlert, X } from 'lucide-react';
import type { McpServerStatus, ModelInfo } from '@atelier/protocol';
import { Badge, Button, Dialog, DialogContent, Icon, Lightbox, Spinner, Tooltip, cn, toast } from '../../components/ui/index.ts';
import { isComposing, isPlainEnter } from '../../lib/composing.ts';
import { blobUrl, saveBlob } from '../../lib/platform.ts';
import { pressIs, useShortcut } from '../../lib/shortcuts.ts';
import { useComposerMenu, type ModelMention, type SlashCommand } from './composer-menu.tsx';
import { leadingCommand } from './command-text.tsx';
import { PlusMenu } from './plus-menu.tsx';
import type { ImageModelChoice } from './image-model.ts';
import type { ResearchSwitch } from './research.ts';
import { QuoteTile } from './quote.tsx';
import { isImage, isText, pastedFiles, type Attachment, type Attachments } from './use-attachments.ts';
import { useIsActiveCell } from '../../lib/split-cell.tsx';
import { useDraft, withLine } from '../../lib/drafts.ts';
import { desktop, os } from '../../lib/platform.ts';
import { useAccount, useDictationStatus, usePrefs, useSetPref } from '../../lib/queries.ts';
import { useOpenSettings } from '../../app/navigation.ts';
import { DictateButton, HOLD_MS } from '../dictation/dictate-button.tsx';
import { Waveform } from '../dictation/waveform.tsx';
import { dropSpoken, editSpoken, hearSpoken, startSpoken, type SpokenText } from '@atelier/client/spoken-text.ts';
import { useDictation, type DictationProblem, type GettingReady } from '../dictation/use-dictation.ts';
import { useMacSpeech, usePrefersAtelierModel } from '../dictation/transports.ts';
import { askForPanelMicrophone } from '../../panel/microphone.ts';

export interface ComposerHandle {
  /** Replaces the draft (e.g. with a message rewound to) and focuses the box. */
  setText(text: string): void;
  /** Adds text to the draft on a line of its own (a waiting message taken back), and focuses the box. */
  append(text: string, before?: boolean): void;
  /** Adds an `@path` file mention (a workspace file or folder, Files › Attach as context) after the draft, and focuses the box. */
  mention(path: string): void;
  focus(): void;
}

export interface ComposerProps {
  ref?: Ref<ComposerHandle>;
  variant: 'new' | 'reply';
  /** Names the draft kept when the person leaves and comes back (lib/drafts.ts `draftKeys`); none keeps nothing. */
  draftKey?: string;
  attachments: Attachments;
  model: ModelInfo | undefined;
  streaming: boolean;
  /**
   * `answerWith`: co-op, the model the person named for this message with `@` (`host:<ref>` or `own:<ref>`).
   * The box empties at once, and who sends brings back what couldn't be sent. Or it resolves to whether the message was
   * sent (a new conversation): nothing else goes meanwhile, and after a no the box puts the text back itself, before
   * what was typed since, also into the draft of a page that was left.
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- either nothing to wait for, or the answer
  onSubmit(text: string, options?: { answerWith?: string }): void | Promise<boolean>;
  onStop?(): void;
  /** Built-in `/` commands; skills and custom commands come from the backend. */
  commands?: SlashCommand[];
  /** The Code workspace: scopes skills and commands, and offers `@` file mentions. */
  workspaceId?: string | null;
  /** Row under the box: left (project), centered (notice) and right (context meter, model). */
  footerStart?: ReactNode;
  footerCenter?: ReactNode;
  footerEnd?: ReactNode;
  autoFocus?: boolean;
  /** The quick question's one slim row, with what goes before the text and after it, and nothing under it. */
  bar?: { start: ReactNode; end: ReactNode };
  /** The 40px one-line box of the Code and Cowork homes and Code sessions (a 48px row otherwise). */
  compact?: boolean;
  /** Overrides the default prompt ("How can I help you today?" / "Reply"). */
  placeholder?: string;
  /** Sees keys first; `preventDefault()` keeps the composer from handling them (Code: Shift+Tab cycles the mode). */
  onKeyDown?(e: KeyboardEvent<HTMLTextAreaElement>): void;
  /** The connectors this session may use, and the ones switched off for it (the + menu lists them). */
  connectors?: ConnectorSwitches;
  /** Research on or off (the + menu's toggle); absent while web search is off. */
  research?: ResearchSwitch;
  /** The image model for this conversation (the + menu's row); absent with fewer than two to choose between. */
  imageModel?: ImageModelChoice;
  /** A new conversation: + › Add folder makes it work in the folder picked. */
  onAddFolder?(workspaceId: string): void;
  /**
   * What the run waits on (a permission prompt, a question, a plan, a folder change): docked to the top of the box, so
   * it is where the person is typing and the transcript stays what was said.
   */
  dock?: ReactNode;
  /** A temporary chat: the box gets a dashed border, so the state is clear where the person types. */
  temporary?: boolean;
  /**
   * A short guess at the person's next message (Code and Cowork): shown in place of the prompt while the box is empty,
   * Tab puts it in. Typing anything, or putting it in, sets it aside until the next one.
   */
  suggestion?: string | null;
  /** Co-op: called as the person types (the page tells the others, at most every 2 s). */
  onTyping?(): void;
  /** A line just above the box, aligned with it, that takes no room (co-op's "Ada is typing…"). */
  above?: React.ReactNode;
  /** Co-op: the box can't send (co-op ended, or the person watches); this says why, in its place. */
  readOnly?: string | null;
  /** Co-op guests: the host's backend picks the model, so sending doesn't wait for one here. */
  anyModel?: boolean;
  /** Co-op: the models `@` offers to answer one message (whose they are in `group`). */
  answerModels?: readonly ModelMention[];
}

export interface ConnectorSwitches {
  list: readonly McpServerStatus[];
  off: readonly string[];
  onChange(off: string[]): void;
}

/**
 * The message box. New chats get the tall 640px variant with the attach button inside;
 * conversations get a one-row 768px reply box that grows with its content (max 384px).
 */
export function Composer({
  ref,
  variant,
  draftKey,
  attachments,
  model,
  streaming,
  onSubmit,
  onStop,
  commands = [],
  workspaceId,
  footerStart,
  footerCenter,
  footerEnd,
  autoFocus,
  bar,
  compact,
  placeholder,
  onKeyDown,
  connectors,
  research,
  imageModel,
  onAddFolder,
  dock,
  temporary,
  suggestion,
  onTyping,
  above,
  readOnly,
  anyModel = false,
  answerModels,
}: ComposerProps) {
  const [text, setText, keptText] = useDraft(draftKey);
  // Co-op: the model this message asked for with `@`, until it is sent or removed.
  const [answerWith, setAnswerWith] = useState<ModelMention | null>(null);
  // Offered whenever the box is empty, until the next message is sent (the backend then drops it).
  // The box shows and sends plain text: a bold word loses its stars.
  const suggested = suggestion && text === '' && !streaming ? suggestion.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '$1') : null;
  const [caret, setCaret] = useState(0);
  // Where the caret goes once the text a menu pick (or a rewind) put in has rendered.
  const placeCaret = useRef<number | null>(null);
  /** The same for words that came in by voice, and whether the box scrolls to them. */
  const placeSelection = useRef<[number, number] | null>(null);
  const followWords = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // The text as it is now, also between two changes that aren't drawn yet (two messages given back at once).
  const textRef = useRef(text);
  useLayoutEffect(() => {
    textRef.current = text;
  });
  const replace = (next: string, at: number) => {
    textRef.current = next;
    setText(next);
    setCaret(at);
    placeCaret.current = at;
    input.current?.focus();
  };
  useImperativeHandle(ref, () => ({
    setText: (next) => replace(next, next.length),
    append: (more, before) => replace(before ? withLine(more, textRef.current) : withLine(textRef.current, more), Number.MAX_SAFE_INTEGER),
    mention: (path) => replace(`${text.trim() ? `${text.replace(/\s+$/, '')} ` : ''}@${path} `, Number.MAX_SAFE_INTEGER),
    focus: () => input.current?.focus(),
  }));
  const menu = useComposerMenu({ text, caret, commands, workspaceId, ...(answerModels?.length ? { models: answerModels, onModel: setAnswerWith } : {}), onChange: replace, onEnter: () => submit() });


  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus, draftKey]);

  // ⌘U / Ctrl+U (or the person's own): upload or add files, wherever the focus is on the page (in a split view: in the
  // cell you are working in).
  const activeCell = useIsActiveCell();
  const upload = useShortcut('upload');
  useEffect(() => {
    if (!activeCell || !upload) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!pressIs(upload, e)) return;
      e.preventDefault();
      fileInput.current?.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeCell, upload]);

  const lead = leadingCommand(text);
  const mirror = useRef<HTMLDivElement>(null);
  const command = /^\/(\S+)\s*([\s\S]*)$/.exec(text);
  const builtIn = command ? commands.find((c) => c.run && c.name === command[1]) : undefined;
  const hasModel = !!model || anyModel;
  const sendable = (value: string) => hasModel && !attachments.uploading && (value.trim().length > 0 || attachments.items.some((a) => a.status === 'ready'));

  // Dictation (ARCHITECTURE §27): the words go where the caret was, shown as they are heard and kept once it stops.
  const { prefs } = usePrefs();
  const setPref = useSetPref();
  const { account } = useAccount();
  const dictationStatus = useDictationStatus({ enabled: !readOnly });
  // The desktop app on a Mac hears on its own (unless Settings › Developer says Atelier's model); otherwise the backend
  // does, with its own speech model or a provider. Admins see it without a service to use, to learn how to add one.
  const macSpeech = useMacSpeech();
  const atelierModel = usePrefersAtelierModel();
  // Unknown for a moment after launch: the start then waits for main's answer instead of guessing.
  const onMac = atelierModel ? false : macSpeech;
  const canDictate =
    !readOnly && dictationStatus.data?.enabled !== false && (onMac !== false || (!!dictationStatus.data?.enabled && (!!dictationStatus.data.source || account?.role === 'admin')));
  const dictationPrefs = prefs?.dictation ?? { language: 'auto', holdToRecord: true };
  // What the box shows meanwhile, which the person can edit; `text` stays what it was until the dictation ends.
  const [spoken, setSpoken] = useState<SpokenText | null>(null);
  const spokenRef = useRef<SpokenText | null>(null);
  const spokenFor = useRef('');
  const setSpokenNow = (next: SpokenText | null) => {
    spokenRef.current = next;
    setSpoken(next);
  };
  // Words that came while a character was being composed (Japanese, an accent): they wait until it is there.
  const composing = useRef(false);
  const waitingWords = useRef<string | null>(null);
  const hear = (words: string) => {
    const now = spokenRef.current;
    if (!now) return;
    if (composing.current) {
      waitingWords.current = words;
      return;
    }
    const { text: next, grew } = hearSpoken(now, words);
    const el = input.current;
    if (el && next.value !== now.value) {
      // New words take the caret with them; a word that is only corrected leaves it where the person put it.
      const moved = (at: number) => (at > now.to ? at + next.value.length - now.value.length : Math.min(at, next.value.length));
      placeSelection.current = grew ? [next.to, next.to] : [moved(el.selectionStart), moved(el.selectionEnd)];
      followWords.current = grew;
    }
    setSpokenNow(next);
  };
  /** Puts the words in the place they were spoken for; `then` gets the message and where the caret went. */
  const keepSpoken = (words: string, then?: (value: string, caret: number) => void) => {
    const now = spokenRef.current;
    if (!now) return;
    const at = input.current?.selectionStart ?? now.to;
    setSpokenNow(null);
    waitingWords.current = null;
    // The box changed meanwhile (a message put back): the words go after what is there now.
    const { text: last, grew } =
      textRef.current === spokenFor.current ? hearSpoken(now, words || (now.edited ? now.heard : '')) : hearSpoken(startSpoken(textRef.current), now.edited || now.settled ? now.value : words);
    const caret = grew || !(now.edited || now.settled) ? last.to : Math.min(at, last.value.length);
    if (last.value !== textRef.current) replace(last.value, caret);
    else input.current?.focus();
    then?.(last.value, caret);
  };
  const dictation = useDictation({ language: dictationPrefs.language, mac: onMac, onHeard: hear, onEnded: (heard) => keepSpoken(heard) });
  const dictating = spoken !== null;
  const shownText = spoken ? spoken.value : text;
  const empty = !shownText.trim() && !attachments.items.length;
  const canSend = hasModel && !empty;

  const early = useRef(0);
  // Enter while a file was still uploading: the message goes once it is there.
  const [afterUpload, setAfterUpload] = useState(false);
  // A message is on its way to a conversation that is only being made: the next one waits in the box.
  const [leaving, setLeaving] = useState(false);
  const giveBack = useRef((_text: string) => {});
  useLayoutEffect(() => {
    giveBack.current = (unsent) => replace(withLine(unsent, keptText() ?? textRef.current), Number.MAX_SAFE_INTEGER);
  });
  const submit = (value: string = text) => {
    if (leaving) return;
    const lead = /^\/(\S+)\s*([\s\S]*)$/.exec(value);
    const run = lead ? commands.find((c) => c.run && c.name === lead[1]) : undefined;
    if (run) {
      setText('');
      void Promise.resolve(run.run!(lead![2]!.trim())).then((done) => done === false && giveBack.current(value));
      return;
    }
    const failed = attachments.items.find((a) => a.status === 'error');
    if (failed) {
      toast.error(`“${failed.name}” couldn’t be attached, so nothing was sent. ${failed.retry ? 'Try it again or remove it.' : 'Remove it to send the rest.'}`);
      return;
    }
    if (attachments.uploading) {
      setAfterUpload(true);
      return;
    }
    // While the agent works the message is sent all the same: it waits for the agent's next step (or Send now).
    if (!sendable(value)) {
      // Enter right after the page opened, before the models are known: it goes as soon as they are.
      early.current = model ? 0 : Date.now();
      return;
    }
    const sent = answerWith ? onSubmit(value.trim(), { answerWith: answerWith.value }) : onSubmit(value.trim());
    textRef.current = '';
    setText('');
    setAnswerWith(null);
    if (!sent) return;
    setLeaving(true);
    void sent
      .catch(() => false)
      .then((ok) => ok || giveBack.current(value))
      .finally(() => setLeaving(false));
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- sends what the box holds when the upload ends; it runs once per Enter
  useEffect(() => {
    if (!afterUpload || attachments.uploading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the Enter that waited is used up
    setAfterUpload(false);
    submit();
  });

  useEffect(() => {
    if (!model || !early.current) return;
    const soon = Date.now() - early.current < 5000;
    early.current = 0;
    if (soon) submit();
  });

  const startDictation = () => {
    if (!canDictate || spokenRef.current || dictation.phase !== 'idle') return;
    const el = input.current;
    const from = el ? el.selectionStart : text.length;
    const to = el ? el.selectionEnd : text.length;
    spokenFor.current = text;
    followWords.current = true;
    setSpokenNow(startSpoken(text, from, to));
    el?.focus();
    void dictation.start();
  };
  /** What was asked for while the last words were on their way (keys typed, Enter): applied once they are in. */
  const afterStop = useRef<{ send: boolean; typed: string } | null>(null);
  /**
   * Stops listening; `send` sends the message with the words, `typed` is a key pressed meanwhile, typed after them.
   * `force` (the button or the shortcut pressed again while the last words come) stops waiting for them.
   */
  const stopDictation = async (options: { send?: boolean; typed?: string; force?: boolean } = {}) => {
    // Never a microphone left on that nothing can stop: one running without its place in the box is dropped.
    if (!spokenRef.current) {
      if (dictation.phase !== 'idle') dictation.cancel();
      return;
    }
    const pending = afterStop.current;
    if (pending) {
      pending.send ||= !!options.send;
      pending.typed += options.typed ?? '';
      if (options.force) void dictation.stop();
      return;
    }
    const after = { send: !!options.send, typed: options.typed ?? '' };
    afterStop.current = after;
    try {
      const words = await dictation.stop();
      keepSpoken(words, (value, caret) => {
        const message = after.typed ? value.slice(0, caret) + after.typed + value.slice(caret) : value;
        if (after.typed) replace(message, caret + after.typed.length);
        if (after.send) submit(message);
      });
    } finally {
      if (afterStop.current === after) afterStop.current = null;
    }
  };
  const cancelDictation = () => {
    const now = spokenRef.current;
    dictation.cancel();
    afterStop.current = null;
    waitingWords.current = null;
    setSpokenNow(null);
    // What the person wrote or changed meanwhile stays.
    const kept = now && textRef.current === spokenFor.current ? dropSpoken(now) : null;
    if (kept && kept.value !== textRef.current) replace(kept.value, kept.caret);
    else input.current?.focus();
  };
  // Leaving with words heard keeps them in the draft.
  const keepHeard = useRef(() => {});
  useLayoutEffect(() => {
    keepHeard.current = () => {
      const now = spokenRef.current;
      if (now && now.value !== text) setText(now.value);
    };
  });
  useEffect(() => () => keepHeard.current(), []);

  // Escape drops what is being dictated wherever the focus is (the box hands it on to its own keys otherwise).
  useEffect(() => {
    if (!dictating) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.target === input.current) return;
      // Escape in an open menu or dialog closes that.
      if (e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"], [role="listbox"]')) return;
      e.preventDefault();
      cancelDictation();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // The dictate shortcut: pressed, it starts or stops; held (with "Hold to record"), it records until let go.
  const dictateKey = useShortcut('dictate');
  const dictateNow = useRef({ start: startDictation, stop: stopDictation, hold: dictationPrefs.holdToRecord, busy: false });
  useLayoutEffect(() => {
    dictateNow.current = { start: startDictation, stop: stopDictation, hold: dictationPrefs.holdToRecord, busy: dictation.phase !== 'idle' || dictating };
  });
  useEffect(() => {
    if (!activeCell || !dictateKey || !canDictate) return;
    let downAt: number | null = null;
    /** With two boxes on the page (a conversation and its side chat), the one with the focus, else the first of the cell. */
    const mine = () => {
      const box = input.current;
      if (!box) return false;
      const focused = document.activeElement;
      if (focused instanceof HTMLTextAreaElement && focused.getAttribute('aria-label') === 'Message') return focused === box;
      return (box.closest('[data-split-cell="active"]') ?? document).querySelector('textarea[aria-label="Message"]') === box;
    };
    const onDown = (e: globalThis.KeyboardEvent) => {
      if (!pressIs(dictateKey, e)) return;
      e.preventDefault();
      if (e.repeat || (!dictateNow.current.busy && !mine())) return;
      if (dictateNow.current.busy) void dictateNow.current.stop({ force: true });
      else {
        downAt = performance.now();
        dictateNow.current.start();
      }
    };
    const onUp = () => {
      if (downAt === null) return;
      const held = performance.now() - downAt;
      downAt = null;
      if (dictateNow.current.hold && held >= HOLD_MS) void dictateNow.current.stop();
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [activeCell, dictateKey, canDictate]);

  const dictateButton = canDictate && (
    <DictateButton
      phase={dictating && dictation.phase === 'idle' ? 'starting' : dictation.phase}
      holdToRecord={dictationPrefs.holdToRecord}
      shortcut={dictateKey}
      onStart={startDictation}
      onStop={() => void stopDictation({ force: true })}
      language={dictationPrefs.language}
      onLanguage={(code) => setPref.mutate({ path: ['dictation', 'language'], value: code })}
      onHoldToRecord={(on) => setPref.mutate({ path: ['dictation', 'holdToRecord'], value: on })}
    />
  );
  const onSend = dictating ? () => void stopDictation({ send: true }) : () => submit();

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    const scrolled = el.scrollTop;
    el.style.height = `${Math.min(el.scrollHeight, 384)}px`;
    if (spoken) {
      // The new words stay in view; someone changing something further up stays there.
      el.scrollTop = followWords.current && !spoken.after ? el.scrollHeight : scrolled;
      followWords.current = false;
      if (placeSelection.current && document.activeElement === el) el.setSelectionRange(...placeSelection.current);
      placeSelection.current = null;
      if (mirror.current) mirror.current.scrollTop = el.scrollTop;
    }
    if (placeCaret.current !== null) {
      el.setSelectionRange(placeCaret.current, placeCaret.current);
      placeCaret.current = null;
    }
  }, [text, spoken]);

  const attachButton = (
    <>
      <PlusMenu
        onUpload={() => fileInput.current?.click()}
        onSkill={(name) => replace(`/${name} `, name.length + 2)}
        onAddFolder={onAddFolder}
        workspaceId={workspaceId}
        connectors={connectors}
        research={research}
        imageModel={imageModel}
      />
      {research?.on && (
        <Tooltip content="Research is on: each message searches broadly and cites sources">
          <button
            type="button"
            aria-pressed
            onClick={() => research.onChange(false)}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-control-sm text-interactive-text outline-none focus-ring hover:bg-fill-ghost-hover"
          >
            <Icon icon={Telescope} />
            Research
          </button>
        </Tooltip>
      )}
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void attachments.add([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </>
  );

  if (readOnly)
    return (
      <div className="relative mx-auto flex w-full composer-column flex-col gap-2">
        {above && <div className="pointer-events-none absolute inset-x-0 bottom-full px-3 pb-1.5">{above}</div>}
        {/* What the run waits on stays in sight for someone who watches: whose it is to answer. */}
        {dock && <div className="max-h-[60vh] overflow-y-auto rounded-composer bg-raised shadow-composer">{dock}</div>}
        <div role="status" className="flex min-h-12 items-center justify-center rounded-composer bg-fill-ghost-hover px-4 py-3 text-center text-body text-fg-secondary">
          {readOnly}
        </div>
      </div>
    );

  return (
    <div className={cn('relative mx-auto w-full', variant === 'new' ? 'max-w-(--at-layout-composer-width-new-chat)' : 'composer-column')}>
      {above && <div className="pointer-events-none absolute inset-x-0 bottom-full px-3 pb-1.5">{above}</div>}
      {dictation.gettingReady ? <GettingReadyNotice ready={dictation.gettingReady} /> : dictation.problem && <DictationNotice problem={dictation.problem} onClose={dictation.clearProblem} />}
      {menu.menu}
      <div
        data-temporary={temporary || undefined}
        className={cn(
          'flex flex-col overflow-hidden rounded-composer bg-raised transition-[box-shadow,background-color] duration-(--at-duration-base) ease-standard',
          bar ? 'rounded-2xl shadow-[0_0_0_1px_var(--at-color-border),0_4px_16px_rgba(0,0,0,0.24)]' : 'shadow-composer',
          temporary && 'border-[1.5px] border-dashed border-line-stronger shadow-none',
        )}
      >
        {dock && <div className="max-h-[60vh] overflow-y-auto border-b border-line">{dock}</div>}
        <div className={cn('flex flex-col', compact ? 'p-1' : bar ? 'p-3' : 'p-2')}>
        {answerWith && (
          <div className="flex px-1.5 pt-1">
            <span className="flex h-6 max-w-full items-center gap-1.5 rounded-md bg-interactive-subtle pr-0.5 pl-2 text-control-sm text-interactive-text">
              <Icon icon={Bot} size="sm" className="shrink-0" />
              <span className="min-w-0 truncate">
                {answerWith.label} <span className="opacity-70">· {answerWith.group}</span>
              </span>
              <button
                type="button"
                aria-label={`Don’t ask ${answerWith.label}`}
                onClick={() => setAnswerWith(null)}
                className="flex size-5 shrink-0 items-center justify-center rounded-xs outline-none focus-ring hover:bg-interactive/15"
              >
                <Icon icon={X} size="sm" className="size-3" />
              </button>
            </span>
          </div>
        )}
        {(attachments.items.length > 0 || attachments.quotes.length > 0) && (
          <div className="flex gap-2 overflow-x-auto p-1.5 pb-2">
            {attachments.quotes.map((q, i) => (
              <QuoteTile key={`${i}:${q.slice(0, 24)}`} text={q} onRemove={() => attachments.removeQuote(i)} />
            ))}
            {attachments.items.map((a) => (
              <AttachmentTile key={a.key} attachment={a} model={model} onRemove={() => attachments.remove(a.key)} />
            ))}
          </div>
        )}
        <div className="flex items-end gap-1">
          {bar?.start}
          <div className="relative flex min-w-0 flex-1">
          {/* The command the message starts with is blue: a mirror of the text sits under the (then transparent) box. */}
          {lead && !spoken && (
            <div
              ref={mirror}
              aria-hidden
              className={cn(
                'pointer-events-none absolute inset-0 max-h-96 overflow-hidden break-words whitespace-pre-wrap text-composer text-fg',
                variant === 'new' ? 'mt-[5px] ml-2 min-h-[42px]' : 'ml-2 min-h-8 py-[5.5px]',
              )}
            >
              <span className="text-interactive-text">{lead.command}</span>
              {lead.rest}
              {'\n'}
            </div>
          )}
          {/* While dictating, the words that may still change are grey. They are set as the box sets them, so that the caret stands right. */}
          {spoken && (
            <div
              ref={mirror}
              aria-hidden
              data-dictation=""
              className={cn(
                'pointer-events-none absolute inset-0 max-h-96 overflow-hidden break-words whitespace-pre-wrap text-composer text-fg',
                variant === 'new' ? 'mt-[5px] ml-2 min-h-[42px]' : 'ml-2 min-h-8 py-[5.5px]',
              )}
            >
              {spoken.value.slice(0, spoken.from)}
              <span data-live="" className="text-fg-muted">{spoken.value.slice(spoken.from, spoken.to)}</span>
              {spoken.value.slice(spoken.to)}
              {'\n'}
            </div>
          )}
          <textarea
            ref={input}
            rows={1}
            value={shownText}
            readOnly={dictating && dictation.phase === 'finishing'}
            aria-label="Message"
            {...menu.inputProps}
            placeholder={spoken ? 'Listening…' : (suggested ?? placeholder ?? (variant === 'new' ? 'How can I help you today?' : 'Reply'))}
            {...(suggested ? { 'aria-description': `Suggested: ${suggested}. Press Tab to use it.` } : {})}
            onChange={(e) => {
              if (spokenRef.current) {
                if (!afterStop.current) setSpokenNow(editSpoken(spokenRef.current, e.target.value));
                if (e.target.value.trim()) onTyping?.();
                return;
              }
              early.current = 0;
              setAfterUpload(false);
              setText(e.target.value);
              setCaret(e.target.selectionStart);
              if (e.target.value.trim()) onTyping?.();
            }}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={(e) => {
              composing.current = false;
              if (spokenRef.current && !afterStop.current) setSpokenNow(editSpoken(spokenRef.current, e.currentTarget.value));
              const words = waitingWords.current;
              waitingWords.current = null;
              if (words !== null) hear(words);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onScroll={(e) => {
              if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
            }}
            onPaste={(e) => {
              const files = pastedFiles(e.clipboardData);
              if (files.length) {
                e.preventDefault();
                void attachments.add(files);
              }
            }}
            onKeyDown={(e) => {
              // While dictating: Escape drops what was just said, Enter sends the message, any other key edits it as usual. While
              // the last words are on their way, what is typed waits for them.
              if (spokenRef.current) {
                if (isComposing(e) || pressIs(dictateKey, e)) return;
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelDictation();
                } else if (isPlainEnter(e)) {
                  e.preventDefault();
                  void stopDictation({ send: true });
                } else if (afterStop.current && ((e.key.length === 1 && !e.metaKey && !e.ctrlKey) || e.key === 'Backspace' || e.key === 'Delete')) {
                  e.preventDefault();
                  void stopDictation(e.key.length === 1 ? { typed: e.key } : {});
                }
                return;
              }
              onKeyDown?.(e);
              if (e.defaultPrevented) return;
              // Tab takes the suggestion as the person's own text, to send, change or delete.
              if (e.key === 'Tab' && !e.shiftKey && suggested && !isComposing(e)) {
                e.preventDefault();
                setText(suggested);
                setCaret(suggested.length);
                return;
              }
              menu.onKeyDown(e);
              if (e.defaultPrevented) return;
              if (e.key === 'Escape' && afterUpload) {
                e.preventDefault();
                setAfterUpload(false);
                return;
              }
              // Escape interrupts the agent while the box is empty (with text it is left alone).
              if (e.key === 'Escape' && streaming && onStop && text === '' && !isComposing(e)) {
                e.preventDefault();
                onStop();
                return;
              }
              if (isPlainEnter(e)) {
                e.preventDefault();
                submit();
              }
            }}
            className={cn(
              'relative max-h-96 min-w-0 flex-1 resize-none bg-transparent text-composer text-fg outline-none placeholder:text-fg-muted',
              lead && 'text-transparent caret-fg selection:bg-interactive/30 selection:text-transparent',
              spoken && 'text-transparent caret-fg selection:bg-interactive/30 selection:text-transparent',
              // Insets: text starts 16px in, 13px down (new) or centered in 48px (reply).
              variant === 'new' ? 'mt-[5px] ml-2 min-h-[42px]' : 'ml-2 min-h-8 py-[5.5px]',
            )}
          />
          </div>
          {bar?.end}
          {variant === 'reply' && <SendOrStop stop={streaming && empty} waiting={afterUpload || leaving} canSend={canSend || !!builtIn} onSend={onSend} onStop={onStop} idleHint={!bar} dim={!!bar} code={compact} />}
          {variant === 'reply' && !bar && dictateButton}
        </div>
        {variant === 'new' && (
          <div className="mt-2 flex items-center gap-1">
            {attachButton}
            <span className="flex-1" />
            <SendOrStop stop={streaming && empty} waiting={afterUpload || leaving} canSend={canSend || !!builtIn} onSend={onSend} onStop={onStop} code={compact} />
            {dictateButton}
          </div>
        )}
        </div>
      </div>
      {/* Narrow screens drop the centered notice; both sides shrink, their labels truncating.
          As tall as its buttons and the space over them (8 + 32px), or they stick out into the space kept below. */}
      {!bar && <div className="grid h-10 grid-cols-[1fr_auto_1fr] items-center gap-2 px-2 pt-2 max-md:flex max-md:justify-between">
        <div className="flex min-w-0 items-center gap-1">
          {variant === 'reply' && attachButton}
          {footerStart}
        </div>
        <div className="min-w-0 truncate text-caption text-fg-muted max-md:hidden">{footerCenter}</div>
        <div className="flex min-w-0 items-center justify-end gap-1">
          {(dictation.phase === 'listening' || dictation.phase === 'starting') && <Waveform levels={dictation.levels} className="mr-1" />}
          {footerEnd}
        </div>
      </div>}
    </div>
  );
}

/**
 * Chat: Send (clay) once there is something to send, Stop (the same clay button with a filled square) while the agent
 * works and the box is empty. Code and Cowork (`code`) use a plainer send control: no filled button, a return glyph that is
 * muted while there is nothing to send and the text color once there is, and Stop as a ring around a small square.
 * The reply box shows the muted return glyph while empty either way.
 */
function SendOrStop({
  stop,
  waiting,
  canSend,
  onSend,
  onStop,
  idleHint,
  dim,
  code,
}: {
  /** The agent works and there is nothing in the box. */
  stop: boolean;
  /** The message goes by itself in a moment, or is on its way. */
  waiting: boolean;
  canSend: boolean;
  onSend(): void;
  onStop?: () => void;
  idleHint?: boolean;
  /** Shown paler while there is nothing to send, instead of not at all. */
  dim?: boolean;
  code?: boolean | undefined;
}) {
  if (waiting)
    return (
      <span role="status" aria-label="Sending" className="flex size-8 shrink-0 items-center justify-center text-fg-muted">
        <Spinner size="sm" />
      </span>
    );
  if (stop && !canSend)
    return (
      <Tooltip content="Stop">
        <button
          type="button"
          aria-label="Stop"
          onClick={onStop}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg outline-none transition-colors duration-(--at-duration-fast) focus-ring',
            code ? 'text-fg hover:bg-fill-ghost-hover' : 'bg-accent text-on-accent hover:bg-accent-hover',
          )}
        >
          {code ? (
            <span aria-hidden className="flex size-4 items-center justify-center rounded-full border-[1.5px] border-current">
              <span className="size-[6px] rounded-[1.5px] bg-current" />
            </span>
          ) : (
            <Icon icon={Square} size="sm" className="size-3 fill-current" />
          )}
        </button>
      </Tooltip>
    );
  if (!canSend && idleHint)
    return (
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center text-fg-muted">
        <Icon icon={CornerDownLeft} size="sm" />
      </span>
    );
  return (
    <button
      type="button"
      aria-label="Send"
      disabled={!canSend}
      onClick={onSend}
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-lg outline-none transition-opacity duration-(--at-duration-fast) focus-ring',
        code ? 'text-fg hover:bg-fill-ghost-hover disabled:text-fg-muted' : 'bg-accent text-on-accent hover:bg-accent-hover', !code && (dim ? 'disabled:opacity-50' : 'disabled:opacity-0'),
      )}
    >
      <Icon icon={code ? CornerDownLeft : ArrowUp} size="sm" />
    </button>
  );
}

function AttachmentTile({ attachment: a, model, onRemove }: { attachment: Attachment; model: ModelInfo | undefined; onRemove(): void }) {
  const [open, setOpen] = useState(false);
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(a.name)?.[1] ?? a.mime.split('/')[1] ?? 'file').toUpperCase();
  const warning = isImage(a.mime) && model && !model.capabilities.vision ? `${model.displayName} can’t see images; it will be told an image was attached.` : undefined;
  return (
    <div
      className={cn(
        'group/tile relative flex size-[120px] shrink-0 flex-col overflow-hidden rounded-xl bg-bg p-3 inset-ring inset-ring-line',
        a.status === 'error' && 'inset-ring-danger',
      )}
    >
      <button type="button" aria-label={`Open ${a.name}`} disabled={!a.preview && a.status !== 'ready'} onClick={() => setOpen(true)} className="absolute inset-0 z-10 rounded-xl outline-none focus-ring disabled:cursor-default" />
      {a.preview ? (
        <img src={a.preview} alt="" className="absolute inset-0 size-full object-cover" />
      ) : (
        <>
          <span className="line-clamp-2 text-body break-all text-fg">{a.name}</span>
          <span className="mt-0.5 truncate text-caption text-fg-muted">
            {a.lines != null ? `${a.lines} ${a.lines === 1 ? 'line' : 'lines'}` : formatBytes(a.size)}
          </span>
          <Badge className="mt-auto self-start">
            {a.mime === 'application/pdf' ? <Icon icon={FileText} size="sm" className="mr-1 size-3" /> : null}
            {ext}
          </Badge>
        </>
      )}
      {a.status === 'uploading' && (
        <span className="absolute inset-0 flex items-center justify-center bg-bg/60">
          <Spinner />
        </span>
      )}
      {a.status === 'error' && (
        <span role="alert" className="absolute inset-x-0 bottom-0 z-20 flex flex-col items-start gap-0.5 bg-popover px-2 py-1.5 text-caption text-danger-text">
          <span className="line-clamp-2">{a.error}</span>
          {a.retry && (
            <button type="button" onClick={a.retry} className="rounded-xs font-medium underline-offset-2 outline-none hover:underline focus-ring">
              Try again
            </button>
          )}
        </span>
      )}
      {warning && a.status !== 'error' && (
        <Tooltip content={warning}>
          <span className="absolute bottom-2 left-2 flex size-6 items-center justify-center rounded-sm bg-warning-subtle text-warning-text">
            <Icon icon={TriangleAlert} size="sm" />
          </span>
        </Tooltip>
      )}
      <button
        type="button"
        aria-label={`Remove ${a.name}`}
        onClick={onRemove}
        className="absolute top-1.5 right-1.5 z-20 hidden size-6 items-center justify-center rounded-full bg-popover text-fg-secondary shadow-sm outline-none group-hover/tile:flex [@media(hover:none)]:flex focus-visible:flex focus-ring"
      >
        <Icon icon={X} size="sm" className="size-3.5" />
      </button>
      {isImage(a.mime) && a.preview
        ? <Lightbox images={[{ src: a.preview, alt: a.name }]} index={open ? 0 : null} onIndexChange={(index) => setOpen(index !== null)} />
        : open && <AttachmentPreview attachment={a} onClose={() => setOpen(false)} />}
    </div>
  );
}

function AttachmentPreview({ attachment, onClose }: { attachment: Attachment; onClose(): void }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [pdf, setPdf] = useState<string | null>(null);
  const sha = attachment.file?.blob;
  useEffect(() => {
    if (!sha || (!isText(attachment.mime) && attachment.mime !== 'application/pdf')) return;
    const controller = new AbortController();
    let url: string | undefined;
    void fetch(blobUrl(sha), { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error('Could not load attachment');
      if (attachment.mime === 'application/pdf') {
        const bytes = await response.arrayBuffer();
        if (!controller.signal.aborted) { url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); setPdf(url); }
      } else {
        const content = await response.text();
        if (!controller.signal.aborted) setText(content.slice(0, 200_000));
      }
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [sha, attachment.mime]);
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent title={attachment.name}>
      {isText(attachment.mime)
        ? <pre className="max-h-[60vh] overflow-auto rounded-lg bg-bg-sunken p-4 font-mono text-code whitespace-pre-wrap break-words">{error ? 'Could not load this attachment.' : text ?? 'Loading attachment…'}</pre>
        : attachment.mime === 'application/pdf'
          ? pdf ? <iframe title={attachment.name} src={pdf} className="h-[60vh] w-full rounded-lg border-0" /> : <p>{error ? 'Could not load this attachment.' : 'Loading attachment…'}</p>
          : <p className="text-body text-fg-secondary">{formatBytes(attachment.size)} · {attachment.mime}</p>}
      {sha && <Button onClick={() => void saveBlob(sha, attachment.name)}>Save file</Button>}
    </DialogContent>
  </Dialog>;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Drop target: shows an overlay while files are dragged over and hands them to `onFiles`. */
export function FileDropZone({ onFiles, label = 'Drop files to attach', children }: { onFiles(files: File[]): void; label?: string; children: ReactNode }) {
  const [over, setOver] = useState(0);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(e) => hasFiles(e) && setOver((n) => n + 1)}
      onDragLeave={(e) => hasFiles(e) && setOver((n) => Math.max(0, n - 1))}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(0);
        onFiles([...e.dataTransfer.files]);
      }}
    >
      {children}
      {over > 0 && (
        <div className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-interactive bg-interactive-subtle text-interactive-text">
          <Icon icon={Paperclip} size="lg" />
          <span className="text-body-strong">{label}</span>
        </div>
      )}
    </div>
  );
}

/** The first dictation fetches the speech model: how far it got, above the box. */
function GettingReadyNotice({ ready }: { ready: GettingReady }) {
  const percent = ready.fraction === null ? null : Math.round(ready.fraction * 100);
  const mb = (n: number) => Math.round(n / 1e6);
  return (
    <div role="status" className="mb-2 flex items-center gap-2 rounded-lg bg-interactive-subtle px-3 py-2 text-body text-interactive-text">
      <Spinner size="sm" className="shrink-0" />
      <span className="min-w-0 flex-1">
        {ready.kind === 'mac'
          ? `Getting the Mac’s speech recognition for this language ready${percent === null ? '' : `: ${percent} %`}…`
          : `Dictation is getting ready: downloading its speech model${ready.total ? ` (${mb(ready.received ?? 0)} of ${mb(ready.total)} MB)` : ''}. After that it works on its own.`}
      </span>
    </div>
  );
}

/** Why dictation stopped or didn't start, above the box, with what helps; good news fades after a few seconds. */
function DictationNotice({ problem, onClose }: { problem: DictationProblem; onClose(): void }) {
  useEffect(() => {
    if (problem.tone !== 'info') return;
    const timer = setTimeout(onClose, 6000);
    return () => clearTimeout(timer);
  }, [problem, onClose]);
  return (
    <div
      role={problem.tone === 'info' ? 'status' : 'alert'}
      className={cn('mb-2 flex items-start gap-2 rounded-lg px-3 py-2 text-body', problem.tone === 'info' ? 'bg-interactive-subtle text-interactive-text' : 'bg-danger-subtle text-danger-text')}
    >
      <Icon icon={problem.tone === 'info' ? Mic : CircleAlert} size="sm" className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">
        {problem.message}{' '}
        {problem.help === 'microphone-settings' && desktop?.microphone && os !== 'linux' && (
          <button type="button" onClick={() => void desktop?.microphone?.openSettings()} className="rounded-xs font-medium underline-offset-2 outline-none hover:underline focus-ring">
            Open microphone settings
          </button>
        )}
        {problem.help === 'extension-microphone' && (
          <button type="button" onClick={askForPanelMicrophone} className="rounded-xs font-medium underline-offset-2 outline-none hover:underline focus-ring">
            Allow the microphone
          </button>
        )}
        {problem.help === 'settings' && problem.fix && <FixInSettings page={problem.fix.replace(/^settings\//, '')} />}
      </span>
      <button type="button" aria-label="Dismiss" onClick={onClose} className="flex size-5 shrink-0 items-center justify-center rounded-xs outline-none hover:bg-danger/15 focus-ring">
        <Icon icon={X} size="sm" className="size-3.5" />
      </button>
    </div>
  );
}

function FixInSettings({ page }: { page: string }) {
  const openSettings = useOpenSettings();
  return (
    <button type="button" onClick={() => openSettings(page, 'dictation.source')} className="rounded-xs font-medium underline-offset-2 outline-none hover:underline focus-ring">
      Fix in Settings
    </button>
  );
}
