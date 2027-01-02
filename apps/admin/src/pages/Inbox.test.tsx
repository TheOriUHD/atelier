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
