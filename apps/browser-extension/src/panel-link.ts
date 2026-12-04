// What the side panel (packages/ui/src/panel: the app's own chat, built into the extension) and the worker say to each
// other on the panel's runtime port (name "panel"). The panel's side of it is packages/ui/src/panel/link.ts, which keeps
// a copy of these types (the UI package doesn't import the extension's files).

import type { PanelReveal } from '../../../packages/protocol/src/browser.ts';
import type { Source } from './server-link.ts';

/**
 * From the panel: a JSON-RPC message for the app; the tab it shows now (the worker groups it); the tab's chat (null: a
 * new chat there) and that chat's title as it changes; the app's window to show a chat or settings; try connecting again.
 */
export type PanelToWorker =
  | { rpc: unknown }
  | { showing: { tab: number } }
  | { share: { tab: number; session: string | null; title?: string } }
  | { title: { tab: number; title: string } }
  | { reveal: PanelReveal }
  | { chatsOn: Source }
  | { retry: true };

/**
 * From the worker: how the panel's connection is (`open`, with where the artifact pages are served if they are, which
 * connection it chats on, the desktop app or the server this browser signed in to, and which it could; `offline`: not
 * reachable; `closed`: the app answered without a connection, `problem` says why), or a JSON-RPC message for the panel.
 */
export type WorkerToPanel =
  | { state: 'open'; artifacts?: string; on?: Source; choices?: Source[] }
  | { state: 'offline' }
  | { state: 'closed'; problem?: string }
  | { rpc: unknown };
