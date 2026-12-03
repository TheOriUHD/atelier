// What the side panel (panel.ts) and the worker say to each other on the panel's runtime port (name "panel").

/** From the panel: a JSON-RPC message for the app, the tab it shares with a chat (or null: a new chat there), a retry. */
export type PanelToWorker = { rpc: unknown } | { share: { tab: number; session: string | null } } | { retry: true };

/**
 * From the worker: how the panel's connection to the app is (`open`; `offline`: the app isn't reachable; `closed`: the app
 * answered without a connection, `problem` says why), or a JSON-RPC message from the app.
 */
export type WorkerToPanel = { state: 'open' | 'offline' } | { state: 'closed'; problem?: string } | { rpc: unknown };
