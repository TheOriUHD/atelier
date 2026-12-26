import { describe, expect, it } from 'vitest';
import { findRanges } from './find-bar.tsx';
import { firstUnread } from './reading.ts';
import { promptName } from './saved-prompts.tsx';

const page = (html: string) => {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.replaceChildren(root);
  return root;
};
const found = (html: string, query: string) => findRanges(page(html), query).map(String);

describe('find in this chat', () => {
  it('finds text whatever its case, also across bold words and links', () => {
    expect(found('<p>The <b>Moo</b>n and the moon</p>', 'moon')).toEqual(['Moon', 'moon']);
  });
  it('doesn’t join two paragraphs, nor search what nobody sees', () => {
    expect(found('<p>one</p><p>two</p><span class="sr-only">onetwo</span><i aria-hidden="true">onetwo</i>', 'onetwo')).toEqual([]);
  });
  it('keeps its place after a letter whose lower case is longer', () => {
    expect(found('<p>İİ moon</p>', 'moon')).toEqual(['moon']);
  });
  it('finds nothing for spaces', () => expect(found('<p>a b</p>', ' ')).toEqual([]));
});

describe('where a conversation opens', () => {
  const m = (id: string, role: 'user' | 'assistant') => ({ id, role, parts: [] });
  const list = [m('1', 'user'), m('2', 'assistant'), m('3', 'user'), m('4', 'assistant')];
  it('at what came after the last message read', () => {
    expect(firstUnread(list, '2')).toBe('3');
    expect(firstUnread(list, '3')).toBe('4');
  });
  it('at the end when all was read, nothing is known, or only the person’s own message follows', () => {
    expect(firstUnread(list, '4')).toBeNull();
    expect(firstUnread(list, null)).toBeNull();
    expect(firstUnread(list, 'gone')).toBeNull();
    expect(firstUnread(list.slice(0, 3), '2')).toBeNull();
  });
});

it('names a prompt by its first words', () => {
  expect(promptName('Review this pull request for bugs, then tell me what to fix first.\nThanks')).toBe('Review this pull request for');
  expect(promptName('Translate:')).toBe('Translate');
});
