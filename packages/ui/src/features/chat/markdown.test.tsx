import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { imageId } from '@atelier/protocol';
import { SquareTerminal } from 'lucide-react';
import { SessionImagesProvider, imageIndex, type ImageIndex } from '../images/session-images.tsx';
import { displayMathLines, FileLinks, fullPath, Markdown, OpenFilePath, PaneLinks, WorkspaceRoot, withImageIds } from './markdown.tsx';
import { RunInTerminal, isShellLanguage } from './run-in-terminal.ts';

const openExternal = vi.fn();
const platform = vi.hoisted(() => ({ blobScheme: 'https://app.test/api/blobs/' }));
vi.mock('../../lib/platform.ts', () => ({
  openExternal: (url: string) => openExternal(url),
  blobUrl: (sha: string) => `${platform.blobScheme}${sha}`,
  desktop: null,
}));

describe('displayMathLines', () => {
  it('turns a one-line $$…$$ into display math, but not inside code fences', () => {
    expect(displayMathLines('Text\n$$a^2 + b^2$$\nmore')).toBe('Text\n$$\na^2 + b^2\n$$\nmore');
    expect(displayMathLines('```tex\n$$a$$\n```')).toBe('```tex\n$$a$$\n```');
    expect(displayMathLines('costs $$5 and $$6')).toBe('costs $$5 and $$6');
  });
});

describe('Markdown', () => {
  it('shows a source named after its site as a chip, also while the reply streams', () => {
    const text =
      'Ships in November. [PetaPixel: shipping](https://petapixel.com/2026/11/16/x/) and [a long story](https://petapixel.com/y/).';
    for (const streaming of [false, true]) {
      const { container, unmount } = render(<Markdown streaming={streaming} text={text} />);
      const chip = container.querySelector('[data-source]')!;
      expect(chip.tagName).toBe('BUTTON');
      expect(chip.getAttribute('aria-label')).toBe('Source: petapixel.com');
      expect(chip.textContent).toBe('PetaPixel: shipping');
      expect([...container.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['a long story']);
      unmount();
    }
  });

  it('puts a line of nothing but pictures in a row, and leaves a picture inside text where it is', () => {
    const { container } = render(
      <Markdown
        streaming={false}
        text={'![a](https://x.test/a.jpg) ![b](https://x.test/b.jpg)\n\nText with ![c](https://x.test/c.jpg) inside.'}
      />,
    );
    const row = container.querySelector('.atelier-pictures')!;
    expect(row.getAttribute('data-pictures')).toBe('2');
    expect(row.querySelectorAll('img')).toHaveLength(2);
    expect(container.querySelector('p')!.querySelectorAll('img')).toHaveLength(1);
  });

  it('shows a reply that was already under way at once, without fading its words in again', () => {
    const long = 'Word '.repeat(80);
    const joined = render(<Markdown streaming text={long} />);
    expect(joined.container.querySelector('[data-sd-animate]')).toBeNull();
    joined.unmount();
    const fresh = render(<Markdown streaming text="The first words" />);
    fresh.rerender(<Markdown streaming text="The first words of a reply" />);
    expect(fresh.container.querySelector('[data-sd-animate]')).not.toBeNull();
  });

  it('renders blocks with our components instead of the shadcn defaults', () => {
    const { container } = render(
      <Markdown
        streaming={false}
        text={
          '### Title\n\nUse `npm` and [docs](https://example.com).\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst a = 1;\n```'
        }
      />,
    );
    expect(container.firstElementChild!.className).toContain('atelier-prose');
    expect(screen.getByText('Title').tagName).toBe('H3');
    expect(screen.getByText('npm').className).toContain('bg-code-inline-background');

    const table = container.querySelector('table')!;
    expect(table.parentElement!.className).toContain('rounded-md');
    expect(table.parentElement!.hasAttribute('data-prose-block')).toBe(true);

    const code = container.querySelector('pre')!;
    expect(code.textContent).toBe('const a = 1;');
    expect(code.closest('[data-prose-block]')!.textContent).toContain('ts');
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();

    fireEvent.click(screen.getByText('docs'));
    expect(openExternal).toHaveBeenCalledWith('https://example.com/');
  });

  it('keeps dollar amounts as text, so the bold around them still renders, and still typesets real math', async () => {
    const text =
      '**Apple HomeView ($299)** is a new hub; **HomePod mini 2 ($149)** and Apple TV 4K ($299, also $59.95) follow. Inline $x^2$ is math.';
    const { container } = render(<Markdown streaming={false} text={text} />);
    // The amounts stay text; only the real formula is typeset (KaTeX renders one `.katex` element per formula, a moment later).
    await waitFor(() => expect(container.querySelectorAll('.katex')).toHaveLength(1));
    expect(container.textContent).toContain('Apple HomeView ($299)');
    expect(container.textContent).toContain('($149)');
    expect(container.textContent).not.toContain('**');
    expect([...container.querySelectorAll('strong')].map((e) => e.textContent)).toEqual([
      'Apple HomeView ($299)',
      'HomePod mini 2 ($149)',
    ]);
  });

  it("shows Atelier's tags the model quoted escaped as they were, as text, and a file as it is", () => {
    const text = 'The page says ‹project name="x"> and ‹/context-update>, see `‹env>`.\n\n```\n‹/document>\n```';
    const { container, unmount } = render(<Markdown streaming={false} text={text} />);
    expect(container.querySelector('p')!.textContent).toBe(
      'The page says <project name="x"> and </context-update>, see <env>.',
    );
    expect(container.querySelector('pre')!.textContent).toBe('</document>');
    expect(container.querySelector('project')).toBeNull();
    unmount();
    const file = render(<Markdown streaming={false} text="A file with ‹env> in it." verbatim />);
    expect(file.container.querySelector('p')!.textContent).toBe('A file with ‹env> in it.');
  });
});

describe('Run in terminal', () => {
  it('runs once when pressed twice, and says that it was sent', () => {
    const run = vi.fn();
    render(
      <RunInTerminal.Provider value={run}>
        <Markdown streaming={false} text={'```bash\ngit push\n```'} />
      </RunInTerminal.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run in terminal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sent to the terminal' }));
    expect(run.mock.calls).toEqual([['git push']]);
  });

  const block = (language: string, run: ((command: string) => void) | null, streaming = false) =>
    render(
      <RunInTerminal.Provider value={run}>
        <Markdown streaming={streaming} text={`\`\`\`${language}\npip install rich\npython3 demo.py\n\`\`\``} />
      </RunInTerminal.Provider>,
    );

  it('sits next to Copy on a shell block, where a terminal is available, and sends the whole block', () => {
    const run = vi.fn();
    block('bash', run);
    fireEvent.click(screen.getByRole('button', { name: 'Run in terminal' }));
    expect(run).toHaveBeenCalledWith('pip install rich\npython3 demo.py');
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
  });

  it('is left out of other languages, without a terminal and while the block still streams', () => {
    const { unmount } = block('python', vi.fn());
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull();
    unmount();
    const none = block('bash', null);
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull();
    none.unmount();
    // An open fence is still being written; a closed one is whole even while the message streams.
    const run = vi.fn();
    render(
      <RunInTerminal.Provider value={run}>
        <Markdown streaming text={'```bash\npip install ri'} />
      </RunInTerminal.Provider>,
    );
    expect(screen.queryByRole('button', { name: 'Run in terminal' })).toBeNull();
  });

  it('knows the shell languages', () => {
    for (const l of ['bash', 'sh', 'zsh', 'shell', 'Bash', 'powershell', 'pwsh', 'ps1'])
      expect(isShellLanguage(l), l).toBe(true);
    for (const l of ['python', 'ts', 'json', '']) expect(isShellLanguage(l), l).toBe(false);
  });
});

describe('Markdown images', () => {
  it('open bigger in the lightbox', async () => {
    render(<Markdown streaming={false} text={'See ![A chart](https://example.com/chart.png) here.'} />);
    const button = screen.getByRole('button', { name: 'A chart' });
    expect(button.className).toContain('cursor-zoom-in');
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Image' });
    expect(dialog.querySelector('img')!.getAttribute('src')).toBe('https://example.com/chart.png');
  });
});

describe('Markdown images by id', () => {
  const sha = 'abcd1234'.padEnd(64, '0');
  const id = imageId(sha);
  const index: ImageIndex = new Map([[id, { id, blob: sha, mime: 'image/png' }]]);
  const toolImage = {
    id: 'm',
    sessionId: 's',
    parentId: null,
    role: 'tool' as const,
    parts: [
      {
        type: 'tool_result' as const,
        callId: 'c',
        content: [{ type: 'image' as const, mime: 'image/png', blob: sha }],
      },
    ],
    model: null,
    usage: null,
    stopReason: null,
    error: null,
    kind: 'normal' as const,
    summarizesThroughId: null,
    createdAt: 0,
  };
  const shown = (text: string) =>
    render(
      <SessionImagesProvider messages={[toolImage]}>
        <Markdown streaming={false} text={text} />
      </SessionImagesProvider>,
    );

  // Both ways the app addresses a blob: a path in the browser, a custom scheme in the desktop app.
  it.each(['https://app.test/api/blobs/', 'atelier-blob://'])(
    "shows the conversation's image with that id (%s)",
    async (scheme) => {
      platform.blobScheme = scheme;
      shown(`Here you go: ![A kite](atelier-image:${id})`);
      const picture = await screen.findByRole('button', { name: 'A kite' });
      expect(picture.querySelector('img')!.getAttribute('src')).toBe(`${scheme}${sha}`);
    },
  );

  it('shows nothing for an id from outside the conversation', () => {
    platform.blobScheme = 'https://app.test/api/blobs/';
    const view = shown('Look: ![Secret](atelier-image:img_deadbeef)');
    expect(view.container.querySelector('img')).toBeNull();
  });

  it('leaves a file shown verbatim exactly as it is', () => {
    const view = render(<Markdown streaming={false} verbatim text={`![x](atelier-image:${id})`} />);
    expect(view.container.querySelector('img')).toBeNull();
  });

  describe('by the file a tool read', () => {
    const call = {
      ...toolImage,
      id: 'a',
      role: 'assistant' as const,
      parts: [
        {
          type: 'tool_call' as const,
          id: 'c',
          name: 'Read',
          input: { file_path: 'R:\\renders\\Snow-85\\snow-preview.png' },
        },
      ],
    };
    const read = imageIndex([call, toolImage]);
    it.each([
      ['the whole path', 'R:\\renders\\Snow-85\\snow-preview.png'],
      ['forward slashes', 'R:/renders/Snow-85/snow-preview.png'],
      ['a file URL', 'file:///R:/renders/Snow-85/snow-preview.png'],
      ['its end', 'Snow-85/snow-preview.png'],
      ['its name', 'snow-preview.png'],
      ['in angle brackets', '<snow-preview.png>'],
    ])('finds it by %s', (_, source) => {
      expect(withImageIds(`Done: ![The render](${source})`, read)).toBe(
        `Done: ![The render](https://atelier-image.invalid/${id})`,
      );
    });

    it('shows that picture in the reply', async () => {
      platform.blobScheme = 'https://app.test/api/blobs/';
      render(
        <SessionImagesProvider messages={[call, toolImage]}>
          <Markdown streaming={false} text={'Done: ![The render](snow-preview.png)'} />
        </SessionImagesProvider>,
      );
      expect(
        (await screen.findByRole('button', { name: 'The render' })).querySelector('img')!.getAttribute('src'),
      ).toBe(`https://app.test/api/blobs/${sha}`);
    });
  });

  it('leaves out a picture it cannot show instead of saying it was blocked', () => {
    for (const source of [
      '',
      'medea_0085.png',
      'R:\\flamenco\\out.png',
      'file:///tmp/x.png',
      '/tmp/x.png',
      'atelier-image:img_00000000',
    ]) {
      expect(withImageIds(`Before ![Finished render](${source}) after`, index)).toBe('Before  after');
      const view = shown(`Before ![Finished render](${source}) after`);
      expect(view.container.textContent).not.toContain('blocked');
      expect(view.container.querySelector('img')).toBeNull();
      view.unmount();
    }
  });

  it('keeps web pictures and code as they are', () => {
    expect(withImageIds('![a](https://x.test/a.png)', index)).toBe('![a](https://x.test/a.png)');
    expect(withImageIds('```md\n![a](snow.png)\n```', index)).toBe('```md\n![a](snow.png)\n```');
  });

  it('only rewrites ids it knows', () => {
    expect(withImageIds(`a atelier-image:${id} b atelier-image:img_00000000 c`, index)).toBe(
      `a https://atelier-image.invalid/${id} b  c`,
    );
    expect(withImageIds('no ids here', index)).toBe('no ids here');
  });
});

describe('paths in a reply', () => {
  it('are whole paths on the session computer when copied', () => {
    expect(fullPath('src/app.ts', '/Users/p/site')).toBe('/Users/p/site/src/app.ts');
    expect(fullPath('./src/app.ts', '/Users/p/site/')).toBe('/Users/p/site/src/app.ts');
    expect(fullPath('/Users/p/PosternRework', '/Users/p/site')).toBe('/Users/p/PosternRework');
    expect(fullPath('src/app.ts', 'C:\\work\\site')).toBe('C:\\work\\site\\src\\app.ts');
    expect(fullPath('C:\\other\\x.ts', 'C:\\work')).toBe('C:\\other\\x.ts');
    expect(fullPath('src/app.ts', null)).toBe('src/app.ts');
  });

  it('have a right-click menu that copies them, with and without a folder to open them in', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
    const open = vi.fn();
    const { unmount } = render(
      <WorkspaceRoot.Provider value="/Users/p/site">
        <OpenFilePath.Provider value={open}>
          <Markdown streaming={false} text="See `src/app.ts` here." />
        </OpenFilePath.Provider>
      </WorkspaceRoot.Provider>,
    );
    fireEvent.contextMenu(await screen.findByRole('button', { name: 'src/app.ts' }), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy path' }));
    expect(writeText).toHaveBeenLastCalledWith('/Users/p/site/src/app.ts');
    fireEvent.contextMenu(screen.getByRole('button', { name: 'src/app.ts' }), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open in Files' }));
    expect(open).toHaveBeenCalledWith('src/app.ts');
    unmount();
    // In a chat without a folder, the path is plain code with the same menu.
    render(<Markdown streaming={false} text="Saved to `/Users/p/PosternRework`." />);
    fireEvent.contextMenu(await screen.findByText('/Users/p/PosternRework'), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy path' }));
    expect(writeText).toHaveBeenLastCalledWith('/Users/p/PosternRework');
    expect(screen.queryByRole('menuitem', { name: 'Open in Files' })).toBeNull();
  });
});

describe('file links in a reply', () => {
  it('open the file from the folder instead of showing [blocked], and stay plain words without one', async () => {
    const open = vi.fn();
    const { unmount } = render(
      <WorkspaceRoot.Provider value="/home/sandbox/chat">
        <FileLinks.Provider value={open}>
          <Markdown streaming={false} text="[Download the sheet](sheet%20filled.pdf), or read [the docs](https://example.com)." />
        </FileLinks.Provider>
      </WorkspaceRoot.Provider>,
    );
    fireEvent.click(await screen.findByRole('link', { name: 'Download the sheet' }));
    expect(open).toHaveBeenCalledWith({ path: 'sheet filled.pdf', name: 'sheet filled.pdf' });
    expect(screen.getByRole('link', { name: 'the docs' }).getAttribute('href')).toMatch(/^https:\/\/example\.com\/?$/);
    expect(document.body.textContent).not.toContain('blocked');
    unmount();
    render(<Markdown streaming={false} text="[Download the sheet](sheet.pdf)" />);
    expect(await screen.findByText('Download the sheet')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Download the sheet' })).toBeNull();
    expect(document.body.textContent).not.toContain('blocked');
  });

  it('shows a link to a pane with its icon and brings that pane up; its words alone where there are no panes', async () => {
    const open = vi.fn();
    const panes = { icon: (name: string) => (name.startsWith('terminal/') ? SquareTerminal : null), open };
    const { unmount } = render(
      <PaneLinks.Provider value={panes}>
        <Markdown streaming={false} text="It runs in [Dev server](#pane/terminal/k3f9), not in [that](#pane/nothing)." />
      </PaneLinks.Provider>,
    );
    const link = await screen.findByRole('link', { name: 'Dev server' });
    expect(link.parentElement!.querySelector('svg')).toBeTruthy();
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith('terminal/k3f9');
    expect(screen.queryByRole('link', { name: 'that' })).toBeNull();
    unmount();
    render(<Markdown streaming={false} text="It runs in [Dev server](#pane/terminal/k3f9)." />);
    expect(await screen.findByText(/Dev server/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Dev server' })).toBeNull();
    expect(document.body.textContent).not.toContain('blocked');
  });
});
