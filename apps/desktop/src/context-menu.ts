/**
 * The right-click menu of text: Cut, Copy and Paste where something can be typed, Copy for what is selected, a link's
 * address, and the spellings for a word underlined in red. The page's own menus come first: where one opens, Chromium
 * doesn't report the click.
 */
import type { ContextMenuParams, MenuItemConstructorOptions, WebContents } from 'electron';

const SPELLINGS = 5;

type Asked = Pick<ContextMenuParams, 'isEditable' | 'selectionText' | 'misspelledWord' | 'dictionarySuggestions' | 'linkURL' | 'editFlags'>;

export interface ContextMenuActions {
  replace(word: string): void;
  learn(word: string): void;
  copy(text: string): void;
}

/** What the menu holds; empty where there is nothing to do, and then none opens. */
export function contextMenuItems(asked: Asked, act: ContextMenuActions): MenuItemConstructorOptions[] {
  const groups: MenuItemConstructorOptions[][] = [];
  const { isEditable, misspelledWord: word, editFlags: can } = asked;
  if (isEditable && word) {
    const spellings = asked.dictionarySuggestions.slice(0, SPELLINGS);
    groups.push([
      ...(spellings.length ? spellings.map((s) => ({ label: s, click: () => act.replace(s) })) : [{ label: 'No spelling suggestions', enabled: false }]),
      { label: 'Add to Dictionary', click: () => act.learn(word) },
    ]);
  }
  if (/^(https?|mailto):/i.test(asked.linkURL)) {
    groups.push([{ label: /^mailto:/i.test(asked.linkURL) ? 'Copy Email Address' : 'Copy Link', click: () => act.copy(asked.linkURL.replace(/^mailto:/i, '')) }]);
  }
  if (isEditable) {
    groups.push([
      { label: 'Cut', role: 'cut', enabled: can.canCut },
      { label: 'Copy', role: 'copy', enabled: can.canCopy },
      { label: 'Paste', role: 'paste', enabled: can.canPaste },
      { label: 'Select All', role: 'selectAll', enabled: can.canSelectAll },
    ]);
  } else if (asked.selectionText.trim()) groups.push([{ label: 'Copy', role: 'copy', enabled: can.canCopy }]);
  return groups.flatMap((group, i) => (i ? [{ type: 'separator' as const }, ...group] : group));
}

export function addContextMenu(contents: WebContents, open: (items: MenuItemConstructorOptions[]) => void, copy: (text: string) => void): void {
  contents.on('context-menu', (_event, params) => {
    const items = contextMenuItems(params, {
      replace: (word) => contents.replaceMisspelling(word),
      learn: (word) => void contents.session.addWordToSpellCheckerDictionary(word),
      copy,
    });
    if (items.length) open(items);
  });
}
