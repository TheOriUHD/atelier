import { describe, expect, it } from 'vitest';
import { initialLiveState, type LiveSessionState } from '@atelier/client';
import { panelNote, type Message, type Part } from '@atelier/protocol';
import { markdown, panelAsk, panelItems } from './panel-view.ts';

let n = 0;
const message = (role: Message['role'], parts: Part[], extra: Partial<Message> = {}): Message => ({
  id: `m${++n}`,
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
  createdAt: n,
  ...extra,
});
const live = (messages: Message[], extra: Partial<LiveSessionState> = {}): LiveSessionState => ({ ...initialLiveState, status: 'ready', messages, ...extra });

describe('the side panel’s transcript', () => {
  it('shows the person’s words without the hidden note, then the reply and its steps', () => {
    const note = panelNote({ tab: 12, url: 'https://shop.example/cart', title: 'Your cart' });
    const user = message('user', [{ type: 'text', text: 'What is in my cart?' }, { type: 'context', text: note }]);
    const calls = message('assistant', [
      { type: 'tool_call', id: 'c1', name: 'Browser', input: { action: 'read', tab: 12 } },
      { type: 'tool_call', id: 'c2', name: 'Browser', input: { action: 'click', tab: 12, ref: 4, summary: 'Opened the cart' } },
    ]);
    const results = message('tool', [
      { type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'Your cart: 2 items' }] },
      { type: 'tool_result', callId: 'c2', content: [{ type: 'text', text: 'No such element' }], isError: true },
    ]);
    const reply = message('assistant', [{ type: 'text', text: 'Two **books**.' }]);
    const items = panelItems(live([user, calls, results, reply]));
    expect(items.map((i) => i.kind)).toEqual(['user', 'activity', 'text']);
    expect(items[0]).toMatchObject({ kind: 'user', text: 'What is in my cart?' });
    expect(items[1]).toMatchObject({ kind: 'activity', running: false, steps: [{ text: 'Read the page', failed: false }, { text: 'Opened the cart', failed: true }] });
    expect(items[2]).toMatchObject({ kind: 'text', text: 'Two **books**.', streaming: false });
  });

  it('shows a step as running while its run goes on, and the reply streaming', () => {
    const user = message('user', [{ type: 'text', text: 'Fill in the form' }]);
    const step = message('assistant', [{ type: 'tool_call', id: 'c1', name: 'Browser', input: { action: 'type', tab: 3, text: 'Ada' } }]);
    const items = panelItems(live([user, step], { runStartedAt: 5, session: { status: 'running' } as LiveSessionState['session'] }));
    expect(items[1]).toMatchObject({ kind: 'activity', running: true, steps: [{ text: 'Typed Ada', running: true }] });
    const reply = message('assistant', [{ type: 'text', text: 'Done' }]);
    expect(panelItems(live([user, reply], { streamingMessageId: reply.id })).at(-1)).toMatchObject({ kind: 'text', streaming: true });
  });

  it('says what went wrong', () => {
    const failed = message('assistant', [], { error: { code: 'provider', message: 'The model is out of credits.' } });
    expect(panelItems(live([message('user', [{ type: 'text', text: 'hi' }]), failed])).at(-1)).toEqual({ kind: 'error', key: `${failed.id}:error`, text: 'The model is out of credits.' });
  });

  it('asks for permissions and questions the way the app’s answers want them', () => {
    expect(panelAsk(null)).toBeNull();
    expect(panelAsk({ kind: 'permission', id: 'i1', payload: { toolName: 'Browser', input: { action: 'click', summary: 'Placed the order' }, reason: 'Asks before buying', suggestedRule: '' } })).toEqual({ kind: 'permission', id: 'i1', title: 'Allow: Placed the order?', detail: 'Asks before buying' });
    const questions = [{ question: 'Which size?', header: 'Size', options: [{ label: 'M', description: '' }, { label: 'L', description: '' }], multiSelect: false }];
    expect(panelAsk({ kind: 'question', id: 'i2', payload: { callId: 'c', questions } })).toEqual({ kind: 'question', id: 'i2', questions });
    expect(panelAsk({ kind: 'elicitation', id: 'i3', payload: { server: 'x', message: 'Pick a repo' } })).toEqual({ kind: 'elicitation', id: 'i3', text: 'Pick a repo' });
  });
});

describe('the note that shares the tab', () => {
  it('names the tab, its page, and that it is the person’s', () => {
    const note = panelNote({ tab: 42, url: 'https://example.com/a', title: '  Example\n page ' });
    expect(note).toContain('tab 42: "Example page" (https://example.com/a)');
    expect(note).toContain('use the Browser tool on tab 42');
    expect(note).toContain("don't close it");
  });
});

describe('Markdown in the panel', () => {
  it('draws the common marks', () => {
    expect(markdown('# Title\n\nSome **bold** and *it* and `code`.\n\n- one\n- two\n\n1. first\n\n```\nx < y\n```')).toBe(
      '<h3>Title</h3><p>Some <strong>bold</strong> and <em>it</em> and <code>code</code>.</p><ul><li>one</li><li>two</li></ul><ol><li>first</li></ol><pre><code>x &lt; y</code></pre>',
    );
  });

  it('never lets a page or a model put markup or scripts in the panel', () => {
    expect(markdown('<img src=x onerror=alert(1)>')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>');
    expect(markdown('[click](javascript:alert(1))')).toBe('<p>[click](javascript:alert(1))</p>');
    expect(markdown('[x](https://a.example/?q="><script>)')).not.toContain('<script>');
    expect(markdown('See [the shop](https://shop.example/a?b=1&c=2).')).toBe('<p>See <a href="https://shop.example/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">the shop</a>.</p>');
    expect(markdown('Go to https://example.com/x now')).toContain('<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">https://example.com/x</a>');
  });
});
