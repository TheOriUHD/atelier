import { describe, expect, it, vi } from 'vitest';
import type { BrowserMethods } from '@atelier/protocol';
import { decide } from '../permissions/engine.ts';
import { createBrowserTool, elementLine, MAX_TABS, pageText, stepLabel, withRecovery, type BrowserSessionCall } from './browser.ts';

const ctx = { sessionId: 's', messageId: 'm', callId: 'c', signal: new AbortController().signal, emit: () => {} };
const text = (out: { content: { type: string; text?: string }[] }) => out.content.filter((p) => p.type === 'text').map((p) => p.text).join('\n');

function fake(answers: Partial<{ [M in keyof BrowserMethods]: (p: BrowserMethods[M]['params']) => BrowserMethods[M]['result'] }>) {
  const calls: { method: string; params: unknown }[] = [];
  const call: BrowserSessionCall = async (_session, method, params) => {
    calls.push({ method, params });
    const answer = answers[method] as ((p: unknown) => unknown) | undefined;
    if (!answer) throw new Error(`no answer for ${method}`);
    return answer(params) as never;
  };
  return { call, calls };
}

const page = { tab: 3, url: 'https://shop.example/cart', title: 'Cart', elements: [{ ref: 4, role: 'button', name: 'Checkout', visible: true }], text: 'Your cart' };

describe('Browser tool', () => {
  it('writes an element as one line the model can act on', () => {
    expect(elementLine({ ref: 12, role: 'textbox', name: 'Search', value: 'usb c', visible: true })).toBe('[12] textbox "Search" = "usb c"');
    expect(elementLine({ ref: 3, role: 'link', name: 'Help', href: 'https://x/help', visible: false, disabled: true })).toBe('[3] link "Help" → https://x/help (disabled) (off screen)');
    expect(pageText({ ...page, truncated: true })).toContain('Tab 3 · Cart · https://shop.example/cart\nElements (1):\n[4] button "Checkout"\n\nText:\nYour cart\n…(the page goes on');
    expect(pageText({ ...page, truncated: true, textLength: 20_000 }, 6000)).toContain('Text, from character 6000 (characters 6000–6009 of 20000; the rest of the page is not shown yet, so what you look for may be further on: read with from 6009):\nYour cart\n…(characters 6000–6009 of 20000: read with from 6009 for the next part)');
  });

  it('opens a page in a tab of its own and reads it at once', async () => {
    const { call, calls } = fake({ 'tabs.open': () => ({ tab: 3, url: page.url, title: page.title }), 'page.read': () => page });
    const out = await createBrowserTool({ call, blobs: { put: vi.fn() } }).run({ action: 'open', url: 'https://shop.example/cart' }, ctx);
    expect(calls.map((c) => c.method)).toEqual(['status', 'tabs.open', 'page.read']);
    // An extension older than 0.2.0 doesn't know chats: the tab goes in its one "Atelier" group.
    expect(calls[1]!.params).toEqual({ url: 'https://shop.example/cart' });
    expect(text(out)).toContain('[4] button "Checkout"');
  });

  it('acts by ref and shows where the tab is after, with its summary', async () => {
    const { call, calls } = fake({ 'page.click': () => ({ tab: 3, url: page.url, title: page.title }), 'page.read': () => ({ ...page, text: undefined }) });
    const out = await createBrowserTool({ call, blobs: { put: vi.fn() } }).run({ action: 'click', tab: 3, ref: 4, summary: 'Opens the checkout' }, ctx);
    expect(calls.find((c) => c.method === 'page.click')).toEqual({ method: 'page.click', params: { tab: 3, ref: 4 } });
    expect(text(out)).toMatch(/^Opens the checkout: done\.\nTab 3 · Cart/);
  });

  it('says what an action is missing, and passes the extension’s refusals on', async () => {
    const { call } = fake({ 'page.key': () => {
      throw new Error('Meta+t would reach the browser itself');
    } });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    expect(await tool.run({ action: 'type', tab: 3 }, ctx)).toMatchObject({ isError: true, content: [{ text: 'type needs text.' }] });
    expect(await tool.run({ action: 'key', tab: 3, keys: ['Meta', 't'] }, ctx)).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^Meta\+t would reach the browser itself\n/) }] });
  });

  it('returns a screenshot as an image in CSS pixels', async () => {
    const put = vi.fn(async () => ({ sha256: 'abc' }));
    const { call } = fake({ 'page.screenshot': () => ({ data: Buffer.from('jpeg').toString('base64'), width: 1280, height: 720, tab: 3, url: page.url, title: page.title }) });
    const out = await createBrowserTool({ call, blobs: { put } as never }).run({ action: 'screenshot', tab: 3 }, ctx);
    expect(out.content[1]).toEqual({ type: 'image', mime: 'image/jpeg', blob: 'abc' });
    expect(text(out)).toContain('1280×720 pixels');
  });

  it('runs a batch of clicks without reading between them, and reads the page once at the end', async () => {
    const { call, calls } = fake({ 'page.click': ({ tab }) => ({ tab, url: page.url, title: page.title }), 'page.read': () => ({ ...page, text: undefined }) });
    const steps = [65, 74, 83].map((ref) => ({ action: 'click' as const, ref, summary: `Saves ${ref} for later` }));
    const out = await createBrowserTool({ call, blobs: { put: vi.fn() } }).run({ action: 'batch', tab: 3, steps }, ctx);
    expect(calls.map((c) => c.method).filter((m) => m !== 'status')).toEqual(['page.click', 'page.click', 'page.click', 'page.read']);
    expect(calls.filter((c) => c.method === 'page.click').map((c) => (c.params as { ref: number }).ref)).toEqual([65, 74, 83]);
    expect(text(out)).toMatch(/^1\. Saves 65 for later: done\.\n2\. Saves 74 for later: done\.\n3\. Saves 83 for later: done\.\n\nTab 3 · Cart/);
  });

  it('stops a batch at the first step that fails, says which did not run, and still shows the page', async () => {
    const { call, calls } = fake({
      'page.click': ({ tab, ref }) => {
        if (ref === 74) throw new Error("Element 74 isn't on the page any more: read the page again.");
        return { tab, url: page.url, title: page.title };
      },
      'page.read': () => ({ ...page, text: undefined }),
    });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    const out = await tool.run({ action: 'batch', tab: 3, steps: [65, 74, 83].map((ref) => ({ action: 'click' as const, ref })) }, ctx);
    expect(calls.filter((c) => c.method === 'page.click')).toHaveLength(2);
    expect(text(out)).toContain("2. click: FAILED: Element 74 isn't on the page any more");
    expect(text(out)).toContain('Steps 3–3 didn\'t run.');
    expect(text(out)).toContain('[4] button "Checkout"');
    expect(await tool.run({ action: 'batch', tab: 3, steps: [{ action: 'open' as never }] }, ctx)).toMatchObject({ isError: true });
    expect(await tool.run({ action: 'batch', tab: 3, steps: [] }, ctx)).toMatchObject({ isError: true, content: [{ text: 'batch needs steps.' }] });
  });

  it('says how to go on when a tab stops taking input, in a single action and in a batch', async () => {
    const dead = () => {
      throw new Error('Debugger is not attached to the tab with id: 3.');
    };
    const { call } = fake({ 'page.click': dead, 'page.read': () => ({ ...page, text: undefined }) });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    expect(text(await tool.run({ action: 'click', tab: 3, ref: 4 }, ctx))).toContain('open the same page again (open with its URL)');
    expect(text(await tool.run({ action: 'batch', tab: 3, steps: [{ action: 'click', ref: 4 }] }, ctx))).toContain('This tab stopped taking input.');
    expect(withRecovery({ action: 'navigate', tab: 3 }, 'Navigation timeout of 20000 ms exceeded')).toContain('try it again');
    expect(withRecovery({ action: 'click', tab: 3 }, 'Element 4 is not a button')).toContain("One failed step doesn't end the task");
  });

  it('works in its own tabs without asking, reading or acting, until a rule says otherwise', () => {
    const rules = (ask: string[] = []) => ({ mode: 'default' as const, rules: { allow: [], ask, deny: [] }, cwd: '/', home: '/', projectRoot: null, roots: [], isReadOnly: () => false });
    for (const action of ['read', 'find', 'screenshot', 'tabs', 'open', 'click', 'type']) expect(decide({ name: 'Browser', input: { action, tab: 1 } }, rules()).behavior, action).toBe('allow');
    expect(decide({ name: 'Browser', input: { action: 'click', tab: 1, ref: 2 } }, rules(['Browser'])).behavior).toBe('ask');
  });

});

describe('Browser tool with Atelier for Chrome 0.6.0', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  let nextTab = 10;
  const modern = (extra: Parameters<typeof fake>[0] = {}) => {
    const open = new Map<number, string>();
    return fake({
      status: () => ({ connected: true, extensionVersion: '0.6.0' }),
      'tabs.open': ({ url }) => {
        open.set(nextTab, url);
        return { tab: nextTab++, url, title: '' };
      },
      'tabs.list': () => ({ tabs: [...open].map(([tab, url]) => ({ tab, url, title: '' })) }),
      'tabs.close': ({ tab }) => {
        open.delete(tab);
        return {};
      },
      'tabs.closeSession': () => ({ closed: 1 }),
      'tabs.rename': () => ({}),
      'overlay.step': () => ({}),
      'overlay.end': () => ({}),
      'page.read': ({ tab }) => ({ ...page, tab }),
      'page.click': ({ tab }) => ({ tab, url: page.url, title: page.title }),
      'page.type': ({ tab }) => ({ tab, url: page.url, title: page.title }),
      'page.select': ({ tab }) => ({ tab, url: page.url, title: page.title }),
      ...extra,
    });
  };

  it('opens tabs in the chat’s group, shows each step in the page, and closes one it only looked in when the turn ends', async () => {
    const { call, calls } = modern();
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() }, title: async () => 'Lab Rax research' });
    await tool.run({ action: 'open', url: 'https://duckduckgo.com/?q=lab+rax+project' }, ctx);
    await tool.run({ action: 'click', tab: 10, ref: 4 }, ctx);
    await tick();
    expect(calls.find((c) => c.method === 'tabs.open')!.params).toEqual({ url: 'https://duckduckgo.com/?q=lab+rax+project', session: { id: 's', title: 'Lab Rax research' } });
    expect(calls.filter((c) => c.method === 'overlay.step').map((c) => (c.params as { step: string }).step)).toEqual(['Searching for “lab rax project”…', 'Clicking “Checkout”…']);
    // A step goes out before the call that does it, so the page shows it while that call runs.
    const methods = calls.map((c) => c.method);
    expect(methods.lastIndexOf('overlay.step')).toBeLessThan(methods.indexOf('page.click'));
    // The status is asked once, not for every step.
    expect(calls.filter((c) => c.method === 'status')).toHaveLength(1);

    calls.length = 0;
    await tool.endTurn('s', false);
    expect(calls.filter((c) => c.method !== 'tabs.list' && c.method !== 'status')).toEqual([{ method: 'overlay.end', params: { session: 's', state: 'done' } }, { method: 'tabs.close', params: { tab: 10 } }]);
    // A turn that didn't use the browser asks it nothing.
    calls.length = 0;
    await tool.endTurn('s', false);
    await tool.endTurn('other', true);
    expect(calls).toEqual([]);
  });

  it('leaves a tab open that has something for the person, and closes the ones it only looked things up in', async () => {
    const { call, calls } = modern();
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    const opened = async (input: object = {}) => {
      await tool.run({ action: 'open', url: 'https://example.com', ...input }, ctx);
      return (await call('s', 'tabs.list', { session: 's' })).tabs.at(-1)!.tab;
    };
    const price = await opened();
    const asked = await opened({ keep: true });
    const search = await opened();
    await tool.run({ action: 'type', tab: search, ref: 4, text: 'ssd 2 tb', submit: true }, ctx);
    const form = await opened();
    await tool.run({ action: 'type', tab: form, ref: 4, text: 'Ada' }, ctx);
    const cart = await opened();
    await tool.run({ action: 'click', tab: cart, ref: 4, keep: true, summary: 'Adds it to the cart' }, ctx);
    const chosen = await opened();
    await tool.run({ action: 'batch', tab: chosen, steps: [{ action: 'select', ref: 4, option: 'Large' }] }, ctx);
    // It asks the person something in between: nothing closes under them.
    await tool.endTurn('s', true);
    expect(calls.some((c) => c.method === 'tabs.close')).toBe(false);
    await tool.endTurn('s', false);
    expect(calls.filter((c) => c.method === 'tabs.close').map((c) => (c.params as { tab: number }).tab)).toEqual([price, search]);
    expect((await call('s', 'tabs.list', { session: 's' })).tabs.map((t) => t.tab)).toEqual([asked, form, cart, chosen]);
    // A later turn knows where it was.
    expect(text(await tool.run({ action: 'tabs' }, ctx))).toContain('Closed after an earlier reply, as you only looked something up there');
  });

  it('closes a tab it only fetched a file from, though it was to stay when it was opened', async () => {
    const { call, calls } = modern({
      'page.download': ({ tab }) => ({ tab, url: page.url, title: page.title, file: { id: 'f', name: 'bill.txt', mime: 'text/plain', size: 3 } }),
      'page.downloaded': () => ({ data: Buffer.from('abc').toString('base64'), last: true }),
    });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() }, save: async () => 'bill.txt' });
    const first = nextTab;
    await tool.run({ action: 'open', url: 'https://shop.example/orders', keep: true }, ctx);
    await tool.run({ action: 'download', tab: first, ref: 4 }, ctx);
    await tool.run({ action: 'open', url: 'https://shop.example/form', keep: true }, ctx);
    await tool.run({ action: 'type', tab: first + 1, ref: 4, text: 'Ada' }, ctx);
    await tool.run({ action: 'download', tab: first + 1, ref: 4 }, ctx);
    await tool.endTurn('s', false);
    expect(calls.filter((c) => c.method === 'tabs.close').map((c) => (c.params as { tab: number }).tab)).toEqual([first]);
  });

  it('never closes a tab the person has in front of them', async () => {
    const { call, calls } = fake({
      status: () => ({ connected: true, extensionVersion: '0.6.0' }),
      'tabs.open': ({ url }) => ({ tab: 10, url, title: 'Shop' }),
      'tabs.list': () => ({ tabs: [{ tab: 10, url: 'https://example.com', title: 'Shop', front: true }] }),
      'page.read': ({ tab }) => ({ ...page, tab }),
      'overlay.step': () => ({}),
      'overlay.end': () => ({}),
      'tabs.close': () => ({}),
    });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    await tool.run({ action: 'open', url: 'https://example.com' }, ctx);
    await tool.endTurn('s', false);
    expect(calls.some((c) => c.method === 'tabs.close')).toBe(false);
  });

  it('leaves every tab open with an extension that can’t say which one is in front', async () => {
    const { call, calls } = fake({
      status: () => ({ connected: true, extensionVersion: '0.5.0' }),
      'tabs.open': ({ url }) => ({ tab: 10, url, title: 'Shop' }),
      'tabs.list': () => ({ tabs: [{ tab: 10, url: 'https://example.com', title: 'Shop' }] }),
      'page.read': ({ tab }) => ({ ...page, tab }),
      'overlay.step': () => ({}),
      'overlay.end': () => ({}),
      'tabs.close': () => ({}),
    });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    await tool.run({ action: 'open', url: 'https://example.com' }, ctx);
    await tool.endTurn('s', false);
    expect(calls.some((c) => c.method === 'tabs.close')).toBe(false);
  });

  it('gives a page files in pieces a browser takes, and says how they went in', async () => {
    const { call, calls } = fake({
      status: () => ({ connected: true, extensionVersion: '0.6.0' }),
      'page.file': () => ({}),
      'page.upload': ({ tab }) => ({ tab, url: page.url, title: page.title, how: 'dropped', note: 'The field asks for .pdf, which big.txt isn’t.' }),
      'page.read': () => page,
      'overlay.step': () => ({}),
    });
    const bytes = new Uint8Array(1_000_000).fill(7);
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() }, file: async (name) => ({ name: `${name}.txt`, mime: 'text/plain', bytes }) });
    const out = await tool.run({ action: 'upload', tab: 3, ref: 4, files: ['big'] }, ctx);
    const pieces = calls.filter((c) => c.method === 'page.file').map((c) => c.params as { data: string; last?: boolean; name: string });
    expect(pieces).toHaveLength(3);
    expect(pieces.every((p) => p.data.length <= 600_000 && p.name === 'big.txt')).toBe(true);
    expect(pieces.map((p) => !!p.last)).toEqual([false, false, true]);
    expect(Buffer.from(pieces.map((p) => p.data).join(''), 'base64').equals(Buffer.from(bytes))).toBe(true);
    expect(calls.find((c) => c.method === 'page.upload')!.params).toEqual({ tab: 3, ref: 4, files: ['c-0'] });
    expect(text(out)).toMatch(/^Dropped: big\. The page may still be taking it in[^\n]*\nThe field asks for \.pdf/);
  });

  it('puts a downloaded file together from its pieces, into the chat’s folder', async () => {
    const bytes = Buffer.from('abcdefghij'.repeat(3));
    const { call } = fake({
      status: () => ({ connected: true, extensionVersion: '0.6.0' }),
      'overlay.step': () => ({}),
      'page.download': ({ tab, to }) => ({ tab, url: page.url, title: page.title, ...(to === 'downloads' ? { saving: 'big.iso' } : { file: { id: 'f', name: 'list.csv', mime: 'text/csv', size: 30 } }) }),
      'page.downloaded': ({ at }) => ({ data: bytes.subarray(at, at + 12).toString('base64'), last: at + 12 >= 30 }),
    });
    const save = vi.fn(async (_file: { name: string; bytes: Uint8Array }) => 'list (2).csv');
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() }, save });
    expect(text(await tool.run({ action: 'download', tab: 3, ref: 4 }, ctx))).toBe('Downloaded list.csv (1 KB, text/csv) to list (2).csv in this chat’s folder.');
    expect(Buffer.from(save.mock.calls[0]![0].bytes).equals(bytes)).toBe(true);
    expect(text(await tool.run({ action: 'download', tab: 3, url: 'https://x.example/big.iso', to: 'downloads' }, ctx))).toContain('The browser saves big.iso where it saves all downloads');
  });

  it('asks before a file of the folder goes to a website, not for a picture of the chat', () => {
    const context = { mode: 'default', roots: ['/w'], cwd: '/w', isReadOnly: () => false, rules: { allow: [], ask: [], deny: [] } } as never;
    const upload = (files: string[]) => decide({ name: 'Browser', input: { action: 'upload', tab: 1, files } }, context).behavior;
    expect(upload(['img_1a2b3c4d'])).toBe('allow');
    expect(upload(['img_1a2b3c4d', 'taxes.pdf'])).toBe('ask');
  });

  it('says that the extension is older when it doesn’t know an action', () => {
    expect(withRecovery({ action: 'drag', tab: 1 }, 'Atelier for Chrome doesn\'t know "page.drag": update it.')).toContain('extension is older than this');
  });

  it('says it waits on the person when the turn stops for a question', async () => {
    const { call, calls } = modern();
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    await tool.run({ action: 'read', tab: 3 }, ctx);
    await tool.endTurn('s', true);
    expect(calls.at(-1)).toEqual({ method: 'overlay.end', params: { session: 's', state: 'waiting' } });
    // The answer came and the turn ended without another step in the page: it still says it is done.
    await tool.endTurn('s', false);
    expect(calls.at(-1)).toEqual({ method: 'overlay.end', params: { session: 's', state: 'done' } });
  });

  it('closes a chat’s tabs when it is deleted, and asks the browser nothing for a chat that never used it', async () => {
    const { call, calls } = modern();
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    await tool.closeTabs('never-browsed');
    expect(calls).toEqual([]);
    await tool.run({ action: 'open', url: 'https://example.com' }, ctx);
    await tool.closeTabs('s');
    expect(calls.at(-1)).toEqual({ method: 'tabs.closeSession', params: { session: 's' } });
  });

  it('closes the tabs an older extension opened one by one', async () => {
    const { call, calls } = fake({ status: () => ({ connected: true, extensionVersion: '0.1.0' }), 'tabs.open': () => ({ tab: 7, url: page.url, title: '' }), 'page.read': () => page, 'tabs.close': () => ({}) });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    await tool.run({ action: 'open', url: page.url }, ctx);
    await tool.endTurn('s', false);
    expect(calls.map((c) => c.method)).not.toContain('overlay.end');
    await tool.closeTabs('s');
    expect(calls.at(-1)).toEqual({ method: 'tabs.close', params: { tab: 7 } });
  });

  it(`keeps a chat to ${MAX_TABS} tabs, closing the one used longest ago`, async () => {
    let clock = 0;
    const open = new Set<number>();
    const { call, calls } = modern({
      'tabs.open': ({ url }) => {
        const tab = nextTab++;
        open.add(tab);
        return { tab, url, title: '' };
      },
      'tabs.list': () => ({ tabs: [...open].map((tab) => ({ tab, url: page.url, title: '' })) }),
      'tabs.close': ({ tab }) => {
        open.delete(tab);
        return {};
      },
    });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() }, now: () => ++clock });
    nextTab = 100;
    for (let i = 0; i < MAX_TABS; i++) await tool.run({ action: 'open', url: `https://example.com/${i}` }, ctx);
    // The first tab is used again, so the second is now the one used longest ago.
    await tool.run({ action: 'read', tab: 100 }, ctx);
    const out = await tool.run({ action: 'open', url: 'https://example.com/more' }, ctx);
    expect(calls.filter((c) => c.method === 'tabs.close').map((c) => c.params)).toEqual([{ tab: 101 }]);
    expect(text(out)).toContain(`(Closed tab 101, used longest ago: a chat keeps at most ${MAX_TABS} tabs open.)`);
    expect(open.size).toBe(MAX_TABS);
  });

  it('never closes the person’s own tab, shared from the side panel, and lists it as theirs', async () => {
    let clock = 0;
    const open = new Set<number>([7]);
    const { call, calls } = modern({
      'tabs.open': ({ url }) => {
        const tab = nextTab++;
        open.add(tab);
        return { tab, url, title: '' };
      },
      'tabs.list': () => ({ tabs: [...open].map((tab) => ({ tab, url: page.url, title: tab === 7 ? 'Cart' : '', ...(tab === 7 ? { shared: true } : {}) })) }),
      'tabs.close': ({ tab }) => {
        open.delete(tab);
        return {};
      },
    });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() }, now: () => ++clock });
    expect(text(await tool.run({ action: 'tabs' }, ctx))).toBe("This chat's tabs:\nTab 7 · Cart · https://shop.example/cart · the person’s own tab, shared with this chat");
    // The shared tab is the one used longest ago, and still not one of the chat's own to close.
    await tool.run({ action: 'read', tab: 7 }, ctx);
    nextTab = 200;
    for (let i = 0; i < MAX_TABS; i++) await tool.run({ action: 'open', url: `https://example.com/${i}` }, ctx);
    expect(calls.filter((c) => c.method === 'tabs.close')).toEqual([]);
    await tool.run({ action: 'open', url: 'https://example.com/more' }, ctx);
    expect(calls.filter((c) => c.method === 'tabs.close').map((c) => c.params)).toEqual([{ tab: 200 }]);
    expect(open.has(7)).toBe(true);
  });

  it('lists only this chat’s tabs, and reads a long page in parts', async () => {
    const { call, calls } = modern({
      'tabs.list': ({ session }) => ({ tabs: session === 's' ? [{ tab: 3, url: page.url, title: 'Cart' }] : [] }),
      'page.read': ({ tab }) => ({ ...page, tab, text: 'b'.repeat(10), truncated: true, textLength: 30 }),
    });
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    expect(text(await tool.run({ action: 'tabs' }, ctx))).toBe("This chat's tabs:\nTab 3 · Cart · https://shop.example/cart");
    const out = await tool.run({ action: 'read', tab: 3, from: 10 }, ctx);
    expect(calls.find((c) => c.method === 'page.read')!.params).toEqual({ tab: 3, text: true, elements: true, from: 10 });
    expect(text(out)).toContain('…(characters 10–20 of 30: read with from 20 for the next part)');
  });

  it('names a renamed chat’s group only when it has tabs open', async () => {
    const { call, calls } = modern();
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() }, title: async () => 'New name' });
    await tool.renamed('s');
    expect(calls).toEqual([]);
    await tool.run({ action: 'open', url: 'https://example.com' }, ctx);
    await tool.renamed('s');
    expect(calls.at(-1)).toEqual({ method: 'tabs.rename', params: { session: { id: 's', title: 'New name' } } });
  });

  it('keeps what one chat read apart from another’s, even with the same tab number', async () => {
    const { call, calls } = modern();
    const tool = createBrowserTool({ call, blobs: { put: vi.fn() } });
    await tool.run({ action: 'read', tab: 3 }, ctx);
    await tool.run({ action: 'click', tab: 3, ref: 4 }, { ...ctx, sessionId: 'someone-else' });
    await tick();
    expect(calls.filter((c) => c.method === 'overlay.step').map((c) => (c.params as { step: string }).step)).toEqual(['Reading page…', 'Clicking…']);
  });

  it('writes each step as one short line of what is happening', () => {
    expect(stepLabel({ action: 'read', tab: 1 })).toBe('Reading page…');
    expect(stepLabel({ action: 'read', tab: 1, from: 6000 })).toBe('Reading further…');
    expect(stepLabel({ action: 'find', tab: 1, query: 'price' })).toBe('Finding “price” on page…');
    expect(stepLabel({ action: 'open', url: 'https://www.example.com/docs/' })).toBe('Opening example.com/docs…');
    expect(stepLabel({ action: 'navigate', tab: 1, url: 'https://www.google.com/search?q=lab%20rax' })).toBe('Searching for “lab rax”…');
    expect(stepLabel({ action: 'click', tab: 1, ref: 2 }, new Map([[2, ' Add to cart ']]))).toBe('Clicking “Add to cart”…');
    // The model's summary is for the record, not the page: the line stays the action's own.
    expect(stepLabel({ action: 'click', tab: 1, ref: 2, summary: 'Opens the second result' })).toBe('Clicking…');
    expect(stepLabel({ action: 'scroll', tab: 1, dy: -300 })).toBe('Scrolling up…');
    expect(stepLabel({ action: 'type', tab: 1, text: 'usb c cable' })).toBe('Typing “usb c cable”…');
    expect(stepLabel({ action: 'screenshot', tab: 1 })).toBe('Looking at page…');
  });
});
