import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Message } from '@atelier/protocol';
import { forgetShownPages, previewsIn, useShownPages } from './shown-pages.ts';

const message = (id: string, role: Message['role'], parts: Message['parts']): Message => ({
  id,
  sessionId: 's',
  parentId: null,
  role,
  parts,
  model: null,
  usage: null,
  stopReason: null,
  error: null,
  kind: 'normal',
  summarizesThroughId: null,
  createdAt: 0,
});
const call = (id: string, page: string) =>
  message(`a-${id}`, 'assistant', [{ type: 'tool_call', id, name: 'Preview', input: { page } }]);
const result = (id: string, text: string, isError = false) =>
  message(`t-${id}`, 'tool', [
    { type: 'tool_result', callId: id, content: [{ type: 'text', text }], ...(isError ? { isError } : {}) },
  ]);

describe('pages the assistant opened', () => {
  it('are the successful Preview calls, each with the file or address it opened', () => {
    const messages = [
      call('1', 'site'),
      result(
        '1',
        'Opened site/index.html in the browser pane beside the conversation, with the files beside it as they are on disk.',
      ),
      call('2', 'nope.html'),
      result('2', "Couldn't open nope.html: no such file", true),
      call('3', 'localhost:5173'),
      result('3', 'Opened http://localhost:5173/ in the browser pane beside the conversation.'),
      // Still running: nothing yet.
      call('4', 'about.html'),
    ];
    expect(previewsIn(messages)).toEqual([
      { id: '1', target: { kind: 'file', path: 'site/index.html' } },
      { id: '3', target: { kind: 'url', url: 'http://localhost:5173/' } },
    ]);
  });
});

describe('opening them', () => {
  const opened = (id: string) => [
    call(id, 'localhost:5173'),
    result(id, 'Opened http://localhost:5173/ in the browser pane beside the conversation.'),
  ];

  it('opens a page shown while another session was in front when this one is shown again, and never an old one', () => {
    forgetShownPages();
    const onOpen = vi.fn();
    const first = renderHook(({ messages }) => useShownPages('s', messages, true, onOpen), {
      initialProps: { messages: opened('1') },
    });
    // Pages already there the first time the session is shown don't open.
    expect(onOpen).not.toHaveBeenCalled();
    first.unmount();
    // Away in another session, the assistant opened another page: it opens on return, the old one doesn't.
    renderHook(({ messages }) => useShownPages('s', messages, true, onOpen), {
      initialProps: { messages: [...opened('1'), ...opened('2')] },
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ kind: 'url', url: 'http://localhost:5173/' });
  });

  it('keeps each session to its own pages', () => {
    forgetShownPages();
    const onOpen = vi.fn();
    renderHook(() => useShownPages('a', opened('1'), true, onOpen)).unmount();
    renderHook(() => useShownPages('b', [...opened('1'), ...opened('2')], true, onOpen));
    expect(onOpen).not.toHaveBeenCalled();
  });
});
