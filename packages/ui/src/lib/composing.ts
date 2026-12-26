import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * Whether a key belongs to an input method still putting a word together (Japanese, Chinese, a dead key): its Enter
 * takes the word, it doesn't send. Safari ends the composition just before that Enter, so the event says it is over;
 * only its old key code (229, "the input method has it") tells.
 */
export function isComposing(e: KeyboardEvent | ReactKeyboardEvent): boolean {
  const key = 'nativeEvent' in e ? e.nativeEvent : e;
  return key.isComposing || key.keyCode === 229;
}

/** Enter that sends or confirms: not Shift+Enter (a new line), and not the one that takes a composed word. */
export const isPlainEnter = (e: KeyboardEvent | ReactKeyboardEvent): boolean => e.key === 'Enter' && !e.shiftKey && !isComposing(e);
