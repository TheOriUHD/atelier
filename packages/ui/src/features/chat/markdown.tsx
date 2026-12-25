/**
 * Assistant prose on Streamdown. Streamdown's own renderers are styled for shadcn variables we do not
 * have, so every visible element is ours: typography in markdown.css, blocks as components here.
 */
import {
  createContext,
  createElement,
  lazy,
  memo,
  Suspense,
  useContext,
  useDeferredValue,
  useMemo,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Code2, Copy, FileText, FolderSearch, Workflow, type LucideIcon } from 'lucide-react';
import remarkMath from 'remark-math';
import { protectCurrency } from './currency.ts';
import { PANE_LINK, unescapeTags } from '@atelier/protocol';
import {
  defaultRehypePlugins,
  defaultRemarkPlugins,
  Streamdown,
  useIsCodeFenceIncomplete,
  type AnimateOptions,
  type Components,
  type ExtraProps,
} from 'streamdown';
import { cn, Icon, IconButton, Menu, MenuContent, MenuItem, MenuSeparator, toast } from '../../components/ui/index.ts';
import { blobUrl, desktop, openExternal } from '../../lib/platform.ts';
import { referencedImages } from '../artifacts/image-refs.ts';
import { pathKey, useSessionImages, type ImageIndex } from '../images/session-images.tsx';
import { useResolvedTheme } from '../../lib/theme.ts';
import { CodeBlock, CodeFrame, CodePre, useHighlightedLines } from './code-block.tsx';
import { CopyButton } from './copy-button.tsx';
import { ZoomableImage } from './images.tsx';
import { linkTarget } from '@atelier/protocol';
import { citationPlaces, isSourceLink } from './source-link.ts';
import { fileLinkPath } from '../work/folder-paths.ts';
import { LinkWithCard, SourceChip } from './source-chip.tsx';
import './markdown.css';

const Katex = lazy(() => import('./katex.tsx'));
const MermaidDiagram = lazy(() => import('./mermaid-diagram.tsx'));

type HastNode = { type: string; tagName?: string; value?: string; children?: HastNode[] };

/** Source text of a node. Inline code may already be split into animated word spans, so read the tree. */
const textOf = (node: HastNode | undefined): string =>
  node ? (node.value ?? node.children?.map(textOf).join('') ?? '') : '';

const languageOf = (className: string | undefined) => /\blanguage-(\S+)/.exec(className ?? '')?.[1] ?? '';

function MathTex({ tex, display }: { tex: string; display: boolean }) {
  const fallback = <code className="font-mono text-[0.875em]">{tex}</code>;
  const katex = (
    <Suspense fallback={fallback}>
      <Katex tex={tex} display={display} />
    </Suspense>
  );
  return display ? (
    // Room above and below: limits and fractions draw outside the line box, and the scroller would clip them.
    <div data-prose-block className="overflow-x-auto overflow-y-hidden py-2">
      {katex}
    </div>
  ) : (
    katex
  );
}

function MermaidBlock({ source, streaming }: { source: string; streaming: boolean }) {
  const [showSource, setShowSource] = useState(false);
  const theme = useDeferredValue(useResolvedTheme());
  const lines = useHighlightedLines(source, 'mermaid', !streaming);
  const diagram = !streaming && !showSource;
  return (
    <CodeFrame
      label="mermaid"
      actions={
        <>
          {!streaming && (
            <IconButton
              icon={diagram ? Code2 : Workflow}
              label={diagram ? 'Show source' : 'Show diagram'}
              size="sm"
              onClick={() => setShowSource((s) => !s)}
            />
          )}
          <CopyButton text={source} size="sm" label="Copy source" />
        </>
      }
    >
      {diagram ? (
        <Suspense fallback={<div className="mx-3.5 mb-3.5 h-40 rounded-lg bg-skeleton" />}>
          <MermaidDiagram source={source} theme={theme} />
        </Suspense>
      ) : (
        <CodePre lines={lines} streaming={streaming} />
      )}
    </CodeFrame>
  );
}

/** Fenced code: Streamdown hands us the `<code>` of every `<pre>`. */
function Code({ node, className }: ComponentProps<'code'> & ExtraProps) {
  const streaming = useIsCodeFenceIncomplete();
  const language = languageOf(className);
  const code = textOf(node).replace(/\n$/, '');
  if (language === 'math') return <MathTex tex={code} display />;
  if (language === 'mermaid') return <MermaidBlock source={code} streaming={streaming} />;
  if (language === 'draft') return <DraftCard text={code} />;
  return <CodeBlock code={code} language={language} streaming={streaming} />;
}

/**
 * Text the person will send or post themselves (a message, an email, a caption), fenced as `draft`: shown as what it is,
 * a card to copy, not as code.
 */
function DraftCard({ text }: { text: string }) {
  return (
    <div className="not-prose overflow-hidden rounded-2xl border-[0.5px] border-line bg-fill-control">
      <p className="whitespace-pre-wrap px-4 pt-3.5 pb-1 font-sans text-body text-fg">{text}</p>
      <div className="flex items-center justify-end px-2 pb-2">
        <CopyButton text={text} label="Copy" />
      </div>
    </div>
  );
}

/**
 * Opens a file the conversation names in the Files pane (Code sessions); null elsewhere. Inline code that reads as a
 * path (`src/app.ts`, `package.json`) becomes a button that opens it.
 */
export const OpenFilePath = createContext<((path: string) => void) | null>(null);

/** The session's folder on its computer, when it has one: relative paths in replies are taken from it. */
export const WorkspaceRoot = createContext<string | null>(null);

/** Finder, Explorer or a file manager: the item is the desktop app's only. */
const revealLabel = (platform: string) =>
  platform === 'darwin' ? 'Show in Finder' : platform === 'win32' ? 'Show in Explorer' : 'Show in folder';

/** A path from a reply as a whole path on the session's computer (as written when it already is one). */
export function fullPath(path: string, root: string | null): string {
  if (/^(\/|~\/|[a-z]:[\\/]|\\\\)/i.test(path) || !root) return path;
  const sep = root.includes('\\') ? '\\' : '/';
  return `${root.replace(/[\\/]+$/, '')}${sep}${path.replace(/^\.[\\/]/, '').replaceAll('/', sep)}`;
}

/** The right-click menu of a path in a reply: copy it, open it in Files, show it in Finder. */
function usePathMenu(path: string, openPath: ((path: string) => void) | null) {
  const root = useContext(WorkspaceRoot);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const anchor = useMemo(
    () =>
      pointer
        ? { getBoundingClientRect: () => DOMRect.fromRect({ x: pointer.x, y: pointer.y, width: 0, height: 0 }) }
        : undefined,
    [pointer],
  );
  const whole = fullPath(path, root);
  const name =
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? path;
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).catch(() => toast.error('Couldn’t copy to the clipboard.'));
  const reveal = async () => {
    if (!(await desktop!.files.reveal(whole))) toast.error(`${name} isn’t in a folder you opened on this computer.`);
  };
  return {
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.target as Node)) return;
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      setPointer(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: box.left, y: box.bottom });
    },
    menu: pointer && (
      <Menu open onOpenChange={(open) => !open && setPointer(null)}>
        <MenuContent anchor={anchor} className="w-52">
          <MenuItem icon={Copy} onClick={() => copy(whole)}>
            Copy path
          </MenuItem>
          {whole !== path && <MenuItem onClick={() => copy(path)}>Copy relative path</MenuItem>}
          <MenuItem onClick={() => copy(name)}>Copy file name</MenuItem>
          {(openPath || desktop) && <MenuSeparator />}
          {openPath && (
            <MenuItem icon={FileText} onClick={() => openPath(path)}>
              Open in Files
            </MenuItem>
          )}
          {desktop && (
            <MenuItem icon={FolderSearch} onClick={() => void reveal()}>
              {revealLabel(desktop.platform)}
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
    ),
  };
}

const FILE_EXTENSION =
  /\.(tsx?|jsx?|mjs|cjs|json|jsonc|md|mdx|txt|css|scss|html?|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|zsh|ya?ml|toml|ini|lock|sql|vue|svelte|xml|svg|png|jpe?g|gif|webp|env|gitignore|dockerignore|mod|sum|gradle|tf|proto|graphql|csv)$/i;

/** Inline code that names a file: only path characters, and a folder in it or a file extension it ends with. */
export const looksLikePath = (text: string): boolean =>
  text.length <= 300 &&
  /^[\w@~./-]+$/.test(text) &&
  !text.includes('//') &&
  !/^\.+$/.test(text) &&
  (/[\w-]\/[\w.@-]/.test(text) || FILE_EXTENSION.test(text));

function InlineCode(props: ComponentProps<'code'> & ExtraProps) {
  const text = textOf(props.node);
  if (languageOf(props.className) === 'math') return <MathTex tex={text} display={false} />;
  if (looksLikePath(text)) return <InlinePath text={text}>{props.children}</InlinePath>;
  return <PlainCode>{props.children}</PlainCode>;
}

function PlainCode({ children, ...rest }: { children?: ReactNode } & ComponentProps<'code'>) {
  return (
    <code
      {...rest}
      className="rounded-xs bg-code-inline-background px-1 py-px font-mono text-[0.875em] [font-variant-ligatures:none]"
    >
      {children}
    </code>
  );
}

/** A path in a reply: opens in Files where the session has a folder, and has a right-click menu everywhere. */
function InlinePath({ text, children }: { text: string; children?: ReactNode }) {
  const openPath = useContext(OpenFilePath);
  const { onContextMenu, menu } = usePathMenu(text, openPath);
  if (!openPath)
    return (
      <>
        <PlainCode onContextMenu={onContextMenu}>{children}</PlainCode>
        {menu}
      </>
    );
  return (
    <>
      <button
        type="button"
        title="Open in Files"
        onContextMenu={onContextMenu}
        onClick={() => openPath(text)}
        className="rounded-xs bg-code-inline-background px-1 py-px font-mono text-[0.875em] text-interactive-text outline-none [font-variant-ligatures:none] focus-ring hover:underline"
      >
        {children}
      </button>
      {menu}
    </>
  );
}

/**
 * How a link in a reply to a file in the conversation's folder opens it ("[Download the sheet](sheet.pdf)"); null
 * where there is no folder. Such a link is otherwise refused by the sanitizer, which shows "[blocked]".
 */
export const FileLinks = createContext<((file: { path: string; name: string }) => void) | null>(null);

/**
 * How a link in a reply to a pane beside the conversation opens it ("[Dev server](#pane/terminal/k3f9)"), and the icon it
 * shows; null where there are no panes, and the link is just its words.
 */
export const PaneLinks = createContext<{ icon(name: string): LucideIcon | null; open(name: string): void } | null>(null);

/** A pane link travels under this made-up address, as a file link does. */
const PANE_HOST = 'https://atelier-pane.invalid/';

/** Streamdown drops a link without a scheme it knows: a file link travels under this made-up address (see withFileLinks). */
const FILE_HOST = 'https://atelier-file.invalid/';

/** Links to files (no scheme, or ChatGPT's `sandbox:`) under FILE_HOST, so they reach Link. */
function withFileLinks(text: string): string {
  if (!text.includes('](')) return text;
  return text.replace(/\]\(<?([^)>\s]+)>?\)/g, (whole, href: string) =>
    href.startsWith(PANE_LINK) ? `](${PANE_HOST}${encodeURIComponent(href.slice(PANE_LINK.length))})` : /^(#|[a-z][a-z0-9+.-]+:)/i.test(href) && !/^sandbox:/i.test(href) ? whole : `](${FILE_HOST}${encodeURIComponent(href)})`,
  );
}

function Link({ node: _node, href, children, ...props }: ComponentProps<'a'> & ExtraProps) {
  const open = useContext(FileLinks);
  const root = useContext(WorkspaceRoot);
  const panes = useContext(PaneLinks);
  if (href?.startsWith(PANE_HOST)) {
    const name = decodeURIComponent(href.slice(PANE_HOST.length));
    const icon = panes?.icon(name);
    if (!panes || !icon) return <>{children}</>;
    return (
      // The icon sits in the link's own padding, so it stays with the first word where a long title wraps.
      <a
        {...props}
        className={cn(props.className, 'relative pl-[1.4em]')}
        href={`${PANE_LINK}${name}`}
        onClick={(e) => {
          e.preventDefault();
          panes.open(name);
        }}
      >
        <Icon icon={icon} className="absolute top-[0.15em] left-0" />
        {children}
      </a>
    );
  }
  if (href?.startsWith(FILE_HOST)) {
    const path = open && root ? fileLinkPath(decodeURIComponent(href.slice(FILE_HOST.length)), root) : null;
    // A file outside the folder, or no folder to open it from: the words, without a dead link.
    if (!open || !path) return <>{children}</>;
    const file = { path, name: path.slice(path.lastIndexOf('/') + 1) };
    return (
      // eslint-disable-next-line jsx-a11y/anchor-is-valid -- a link in the text that opens the file beside the chat
      <a
        {...props}
        href="#"
        title={path}
        onClick={(e) => {
          e.preventDefault();
          open(file);
        }}
      >
        {children}
      </a>
    );
  }
  const external = !!href && /^(https?:|mailto:)/i.test(href);
  // While a reply streams, its words are wrapped in spans for the fade, so read the text from the tree.
  const label = textOf(_node as HastNode | undefined);
  // A link that is a word of its sentence stays text (citationPlaces); what it leads to still shows on pointing at it.
  const word = (_node as { properties?: Record<string, unknown> } | undefined)?.properties?.dataWord === true;
  if (href && !word && isSourceLink(label, href)) return <SourceChip href={href} label={label} />;
  if (href && linkTarget(href)) return <LinkWithCard href={href}>{children}</LinkWithCard>;
  return (
    <a
      {...props}
      href={href === 'streamdown:incomplete-link' ? undefined : href}
      onClick={
        external
          ? (e) => {
              e.preventDefault();
              openExternal(href);
            }
          : undefined
      }
    >
      {children}
    </a>
  );
}

/** Renders the element without Streamdown's (shadcn) classes; markdown.css styles it. */
const plain = (tag: string) =>
  function Plain({ node: _node, ...props }: { node?: unknown }) {
    return createElement(tag, props);
  };

/**
 * Streamdown's sanitizer drops a source whose scheme it doesn't know, and the desktop app addresses its files with its
 * own (`atelier-blob://`). So a conversation's image is written into the text under a made-up https address that gets
 * through, and swapped for the real one here, where the table of the conversation's images is at hand.
 */
const IMAGE_HOST = 'https://atelier-image.invalid/';

function MarkdownImage({ node: _node, alt, src }: ComponentProps<'img'> & ExtraProps) {
  const images = useSessionImages();
  if (typeof src !== 'string' || !src) return null;
  const own = src.startsWith(IMAGE_HOST) ? images.get(src.slice(IMAGE_HOST.length)) : undefined;
  if (src.startsWith(IMAGE_HOST) && !own) return null;
  return (
    <ZoomableImage group={[{ src: own ? blobUrl(own.blob) : src, alt: alt ?? '' }]} className="max-w-full rounded-lg" />
  );
}

/** A paragraph of nothing but pictures (a reply's lead pictures, one line of `![…](…)`) is a row of them. */
function Paragraph({ node, children, ...props }: ComponentProps<'p'> & ExtraProps) {
  const kids = (node as HastNode | undefined)?.children ?? [];
  const pictures = kids.filter((k) => k.type === 'element' && k.tagName === 'img').length;
  const onlyPictures =
    pictures > 0 &&
    kids.every((k) => (k.type === 'element' && k.tagName === 'img') || (k.type === 'text' && !k.value?.trim()));
  if (!onlyPictures) return <p {...props}>{children}</p>;
  return (
    <div data-prose-block data-pictures={Math.min(pictures, 3)} className="atelier-pictures">
      {children}
    </div>
  );
}

const components: Components = {
  p: Paragraph,
  code: Code,
  inlineCode: InlineCode,
  a: Link,
  img: MarkdownImage,
  table: ({ node: _node, ...props }) => (
    <div data-prose-block className="overflow-x-auto rounded-md border border-line">
      <table {...props} className="w-full border-collapse" />
    </div>
  ),
  th: ({ node: _node, ...props }) => (
    <th
      {...props}
      className="h-9 bg-fill-ghost-hover px-[0.75em] py-[0.4375em] text-left font-medium whitespace-nowrap"
    />
  ),
  td: ({ node: _node, ...props }) => <td {...props} className="border-t border-line px-[0.75em] py-[0.4375em]" />,
  ...Object.fromEntries(
    [
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'ul',
      'ol',
      'li',
      'strong',
      'blockquote',
      'hr',
      'thead',
      'tbody',
      'tr',
      'sup',
      'sub',
    ].map((tag) => [tag, plain(tag)]),
  ),
};

type MdNode = { type: string; value?: string; children?: MdNode[] };

/**
 * The model reads Atelier's tags in quoted material escaped (`‹project>`, docs/PROMPTS.md §1.7), and quotes them that
 * way. People see the original characters, as text: turned back in the parsed text and code, so they never become HTML.
 */
function remarkUnescapeTags() {
  const walk = (node: MdNode) => {
    if (node.value !== undefined && node.type !== 'html') node.value = unescapeTags(node.value);
    node.children?.forEach(walk);
  };
  return walk;
}

const verbatimPlugins = [...Object.values(defaultRemarkPlugins), remarkMath];
const remarkPlugins = [...verbatimPlugins, remarkUnescapeTags];
const rehypePlugins = [...Object.values(defaultRehypePlugins), citationPlaces];

/** remark-math only treats `$$` on its own line as display math; models often write `$$ … $$` on one line. */
export function displayMathLines(text: string): string {
  if (!text.includes('$$')) return text;
  let fenced = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^ {0,3}(```|~~~)/.test(line)) fenced = !fenced;
      return fenced ? line : line.replace(/^ {0,3}\$\$([^$]+)\$\$[ \t]*$/, '$$$$\n$1\n$$$$');
    })
    .join('\n');
}

/** `![alt](source)` or `![alt](<source>)`, with an optional title. */
const MARKDOWN_IMAGE = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]*))(?:\s+"[^"\n]*")?\s*\)/g;

/** The conversation's image a file path names: by the whole path, by its end, or by the file's name. */
function imageForPath(source: string, images: ImageIndex): string | undefined {
  const byPath = images.byPath;
  if (!byPath?.size) return undefined;
  let path = source.replace(/^file:\/\/\/?/i, '');
  try {
    path = decodeURI(path);
  } catch {
    // Not percent-encoded after all.
  }
  const key = pathKey(path);
  const exact = byPath.get(key);
  if (exact) return exact;
  for (const [known, id] of byPath)
    if (known.includes('/') && (known.endsWith(`/${key}`) || key.endsWith(`/${known}`))) return id;
  return byPath.get(key.slice(key.lastIndexOf('/') + 1));
}

/**
 * `![alt](atelier-image:img_ab12cd34)` shows the conversation's image with that id, as it does in an artifact. Here the
 * page can load the file itself, so no data URL is needed (`MarkdownImage` puts in its address). A file path (`snow.png`,
 * `R:\renders\snow.png`, `file:///…`) shows the picture a tool read from that file. A picture the page can't show (an id
 * from outside the conversation, a file nothing read) is left out, not shown as "[Image blocked]".
 */
export function withImageIds(text: string, images: ImageIndex): string {
  if (!text.includes('![') && !text.includes('atelier-image:')) return text;
  // Code shows its text as written: only prose outside fences is rewritten.
  return text
    .split(/(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}(?:```|~~~)[ \t]*$|(?![\s\S])))/m)
    .map((chunk, i) => (i % 2 ? chunk : imagesIn(chunk, images)))
    .join('');
}

function imagesIn(text: string, images: ImageIndex): string {
  const out = text.replace(
    MARKDOWN_IMAGE,
    (whole, alt: string, bracketed: string | undefined, bare: string | undefined) => {
      const source = (bracketed ?? bare ?? '').trim();
      if (/^(https?:|data:image\/)/i.test(source)) return whole;
      const id = source.startsWith('atelier-image:')
        ? source.slice('atelier-image:'.length)
        : imageForPath(source, images);
      return id && images.has(id) ? `![${alt}](${IMAGE_HOST}${id})` : '';
    },
  );
  // An id written some other way (an `<img src>`, a bare reference) is swapped where it stands, or emptied.
  if (!out.includes('atelier-image:')) return out;
  let rest = out;
  for (const id of referencedImages(out))
    rest = rest.replaceAll(`atelier-image:${id}`, images.has(id) ? `${IMAGE_HOST}${id}` : '');
  return rest;
}

/** More text than a reply has in its first moments: a reply this long when it mounts was already under way. */
const JOINED_MIDWAY_CHARS = 160;

/** New words are wrapped and staggered by Streamdown; markdown.css fades each one in over 600ms. */
const animated: AnimateOptions = { animation: 'fadeIn', duration: 600, stagger: 30 };
const linkSafety = { enabled: false };

/**
 * Assistant prose. Blocks are memoized by Streamdown, so streaming only re-renders the last block. `verbatim` shows a
 * file as it is, without turning escaped tags back.
 */
export const Markdown = memo(function Markdown({
  text,
  streaming,
  verbatim = false,
}: {
  text: string;
  streaming: boolean;
  verbatim?: boolean;
}) {
  const images = useSessionImages();
  // Coming back to a chat while a reply streams mounts all of its text at once: faded in word by word, the page would
  // sit empty and then type the reply out again. Such a reply shows at once and stays without the fade.
  const [joinedMidway] = useState(() => streaming && text.length > JOINED_MIDWAY_CHARS);
  return (
    <Streamdown
      className="atelier-prose"
      components={components}
      remarkPlugins={verbatim ? verbatimPlugins : remarkPlugins}
      rehypePlugins={rehypePlugins}
      animated={animated}
      isAnimating={streaming && !joinedMidway}
      parseIncompleteMarkdown={streaming}
      linkSafety={linkSafety}
      controls={false}
    >
      {displayMathLines(protectCurrency(verbatim ? text : withFileLinks(withImageIds(text, images))))}
    </Streamdown>
  );
});
