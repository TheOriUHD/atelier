/**
 * How a card or a visual in a reply puts words into the message box ("I got 4 of 5…"): the person reads, changes and
 * sends them; nothing is ever sent for them. Null where there is no box (a shared view), and then no such button shows.
 */
import { createContext, useContext } from 'react';

export const MessageBox = createContext<((text: string) => void) | null>(null);
export const useMessageBox = () => useContext(MessageBox);
