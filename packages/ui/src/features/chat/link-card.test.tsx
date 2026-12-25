import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from './markdown.tsx';

const openExternal = vi.fn();
const call = vi.fn();
vi.mock('../../lib/platform.ts', () => ({ openExternal: (url: string) => openExternal(url), blobUrl: (sha: string) => sha, desktop: null }));
vi.mock('../../lib/rpc.ts', () => ({ rpc: () => ({ call }) }));
afterEach(() => vi.clearAllMocks());

const REPO = 'https://github.com/OpenIV-Team/RAGE-StringsDatabase';
const CARD = { site: 'github', title: 'RAGE-StringsDatabase', by: 'OpenIV-Team', text: 'Known file names', facts: [{ kind: 'star', text: '56 stars' }, { kind: 'language', text: 'C#' }] };
const show = (text: string, streaming = false) => render(<Markdown streaming={streaming} text={text} />).container;

describe('links to known sites', () => {
  it('stay text as a word of their sentence, and are a chip after it', () => {
    for (const streaming of [false, true]) {
      const view = show(`The names are publicly available on [GitHub](${REPO}). [OpenIV](https://openiv.com/)`, streaming);
      expect([...view.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['GitHub']);
      expect([...view.querySelectorAll('[data-source]')].map((c) => c.textContent)).toEqual(['OpenIV']);
      expect(view.textContent).toBe('The names are publicly available on GitHub. OpenIV');
    }
  });

  it('put the full stop before the chip, and name the repository on it', () => {
    const view = show(`They keep a list of names [GitHub](${REPO}). More follows.`);
    expect(view.querySelector('[data-source]')!.textContent).toBe('RAGE-StringsDatabase');
    expect(view.textContent).toBe('They keep a list of names. RAGE-StringsDatabase More follows.');
  });

  it('show the repository’s card, which opens the page', async () => {
    call.mockResolvedValue({ card: CARD });
    const view = show(`They keep a list. [GitHub](${REPO})`);
    fireEvent.click(view.querySelector('[data-source]')!);
    expect(await screen.findByText('56 stars')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('links.card', { url: REPO });
    expect(screen.getByText('Known file names')).toBeTruthy();
    fireEvent.click(document.querySelector('[data-link-card="github"]')!);
    expect(openExternal).toHaveBeenCalledWith(REPO);
  });

  it('say which repository it is when nothing can be looked up', async () => {
    call.mockRejectedValue(new Error('Unknown method'));
    const view = show('They keep a list. [GitHub](https://github.com/a/other-repo)');
    fireEvent.click(view.querySelector('[data-source]')!);
    const card = await vi.waitFor(() => document.querySelector('[data-link-card="github"]')!);
    await vi.waitFor(() => expect(card.querySelector('[aria-label="Looking it up"]')).toBeNull());
    expect(card.textContent).toBe('GitHubother-repo');
  });

  it('ask nothing about other sites', async () => {
    const view = show('It is back. [OpenIV](https://openiv.com/news)');
    fireEvent.click(view.querySelector('[data-source]')!);
    const card = await vi.waitFor(() => document.querySelector('[data-link-card]')!);
    expect(card.textContent).toBe('openiv.comopeniv.com/news');
    expect(call).not.toHaveBeenCalled();
  });
});
