// What the side panel (packages/ui/src/panel: the app's own chat, built into the extension) and the worker say to each
// other on the panel's runtime port (name "panel"). The panel's side of it is packages/ui/src/panel/link.ts, which keeps
// a copy of these types (the UI package doesn't import the extension's files).

import type { PanelReveal } from '../../../packages/protocol/src/browser.ts';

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
  | { retry: true };

/**
 * From the worker: how the panel's connection to the app is (`open`; `offline`: the app isn't reachable; `closed`: the app
 * answered without a connection, `problem` says why), or a JSON-RPC message from the app.
 */
export type WorkerToPanel = { state: 'open' | 'offline' } | { state: 'closed'; problem?: string } | { rpc: unknown };
