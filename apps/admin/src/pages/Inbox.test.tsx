// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigate } from '../lib/router';
import { Inbox } from './Inbox';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('the inbox search box', () => {
  let root: Root;
  let host: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ rows: [], next: null, total: 0, statuses: [] }), { status: 200 }),
      ),
    );
    history.replaceState(null, '', '/issues?q=crash');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('follows the address when the search changes from outside', async () => {
    await act(async () => root.render(<Inbox kind="issue" />));
    const box = () => host.querySelector('input[type="search"], input[placeholder^="Search"]') as HTMLInputElement;
    expect(box().value).toBe('crash');

    // The sidebar's link to the inbox drops the search.
    await act(async () => navigate('/issues'));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(location.search).toBe('');
    expect(box().value).toBe('');

    // Back brings it again.
    history.replaceState(null, '', '/issues?q=crash');
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(location.search).toBe('?q=crash');
    expect(box().value).toBe('crash');
  });
});

describe('the inbox pages', () => {
  let root: Root;
  let host: HTMLElement;
  let deleted: Set<string>;
  let failMore: boolean;

  const row = (id: string) => ({
    id,
    title: `Report ${id}`,
    status: 'open',
    labels: [],
    version: '1.0.0',
    os: null,
    arch: null,
    osName: null,
    receivedAt: '2026-12-01T00:00:00Z',
    seenAt: null,
    hasDiagnostics: false,
    hasChat: false,
    screenshots: 0,
  });
  const all = ['a', 'b', 'c', 'd'];

  beforeEach(() => {
    deleted = new Set();
    failMore = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: { method?: string; body?: string }) => {
        if (init.method === 'POST') {
          for (const id of (JSON.parse(init.body ?? '{}') as { ids: string[] }).ids) deleted.add(id);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        const url = new URL(path, 'http://x');
        const left = all.filter((id) => !deleted.has(id));
        const before = url.searchParams.get('before');
        if (before && failMore) return new Response(JSON.stringify({ error: 'Page failed.' }), { status: 500 });
        const start = before ? left.indexOf(before) + 1 : 0;
        const page = left.slice(start, start + 2);
        const next = start + 2 < left.length ? page[page.length - 1] : null;
        return new Response(
          JSON.stringify({ rows: page.map(row), next, total: left.length, statuses: ['open', 'fixed'] }),
          { status: 200 },
        );
      }),
    );
    history.replaceState(null, '', '/issues');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const ids = () => [...host.querySelectorAll('tbody tr td.font-mono')].map((td) => td.textContent);
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement;
  const settle = async () => {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  };

  it('starts over after a deletion instead of keeping the pages loaded before it', async () => {
    await act(async () => root.render(<Inbox kind="issue" />));
    await settle();
    await act(async () => button('Load more').click());
    await settle();
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);

    const box = host.querySelector('input[type="checkbox"][aria-label="Select a"], [aria-label="Select a"]');
    await act(async () => (box as HTMLElement).click());
    await act(async () => button('Delete').click());
    await settle();
    const confirm = [...host.querySelectorAll('button')].filter((b) => b.textContent === 'Delete').pop();
    await act(async () => confirm!.click());
    await settle();
    expect(ids()).toEqual(['b', 'c']);
  });

  it('shows why a further page failed to load', async () => {
    await act(async () => root.render(<Inbox kind="issue" />));
    await settle();
    failMore = true;
    await act(async () => button('Load more').click());
    await settle();
    expect(host.textContent).toContain('Page failed.');
  });
});
