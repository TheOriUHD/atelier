import { describe, expect, it, vi } from 'vitest';
import { contextMenuItems } from './context-menu.ts';

const can = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true } as never;
const asked = { isEditable: false, selectionText: '', misspelledWord: '', dictionarySuggestions: [], linkURL: '', editFlags: can };
const act = () => ({ replace: vi.fn(), learn: vi.fn(), copy: vi.fn() });
const labels = (input: Partial<typeof asked> & Record<string, unknown>) => contextMenuItems({ ...asked, ...input } as never, act()).map((i) => i.label ?? '-');

describe('the right-click menu', () => {
  it('has Cut, Copy and Paste in a message box, and Copy for a selection', () => {
    expect(labels({ isEditable: true })).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
    expect(labels({ selectionText: 'a word' })).toEqual(['Copy']);
  });

  it('does not open where there is nothing to do', () => {
    expect(labels({})).toEqual([]);
    expect(labels({ selectionText: ' \n' })).toEqual([]);
    expect(labels({ linkURL: 'app://ui/index.html#/chat/x' })).toEqual([]);
  });

  it('offers spellings, and learns a word', () => {
    const to = act();
    const items = contextMenuItems({ ...asked, isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten', 'tech', 'eh', 'heh', 'meh'] }, to);
    expect(items.map((i) => i.label ?? '-').slice(0, 7)).toEqual(['the', 'ten', 'tech', 'eh', 'heh', 'Add to Dictionary', '-']);
    (items[0]!.click as () => void)();
    (items[5]!.click as () => void)();
    expect(to.replace).toHaveBeenCalledWith('the');
    expect(to.learn).toHaveBeenCalledWith('teh');
    expect(labels({ isEditable: true, misspelledWord: 'xqzt' })[0]).toBe('No spelling suggestions');
  });

  it('copies a link', () => {
    const to = act();
    const items = contextMenuItems({ ...asked, linkURL: 'mailto:a@b.example' }, to);
    expect(items[0]!.label).toBe('Copy Email Address');
    (items[0]!.click as () => void)();
    expect(to.copy).toHaveBeenCalledWith('a@b.example');
  });
});
