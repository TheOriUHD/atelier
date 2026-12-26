// The parts of the extension APIs Atelier for Chrome and Atelier for Firefox use (Manifest V3), written out so the package
// needs no @types/chrome. Shapes follow https://developer.chrome.com/docs/extensions/reference/api; Firefox has the same
// ones as `browser` (worker.ts `ext`), and a few of its own, marked below.

declare namespace chrome {
  export namespace runtime {
    interface Port {
      name: string;
      postMessage(message: unknown): void;
      disconnect(): void;
      onMessage: Event<(message: unknown, port: Port) => void>;
      onDisconnect: Event<(port: Port) => void>;
    }
    const lastError: { message?: string } | undefined;
    function connectNative(application: string): Port;
    function connect(info: { name: string }): Port;
    const onConnect: Event<(port: Port) => void>;
    function getURL(path: string): string;
    function getManifest(): { version: string; name: string; action?: { default_title?: string } };
    const onStartup: Event<() => void>;
    const onInstalled: Event<(details: { reason: string }) => void>;
    function getPlatformInfo(): Promise<{ os: string; arch: string }>;
    function openOptionsPage(): Promise<void>;
    /** Firefox only: its name and version. */
    const getBrowserInfo: (() => Promise<{ name: string; vendor: string; version: string }>) | undefined;
  }

  export namespace windows {
    const WINDOW_ID_NONE: number;
    function getLastFocused(): Promise<{ id?: number; focused: boolean }>;
    function getCurrent(): Promise<{ id?: number; focused: boolean }>;
    function get(windowId: number): Promise<{ id?: number; state?: string }>;
    const onFocusChanged: Event<(windowId: number) => void>;
  }

  export interface Event<T extends (...args: never[]) => unknown> {
    addListener(callback: T): void;
    removeListener(callback: T): void;
  }

  export namespace tabs {
    interface Tab {
      id?: number;
      windowId: number;
      url?: string;
      pendingUrl?: string;
      title?: string;
      status?: 'loading' | 'complete' | 'unloaded';
      groupId: number;
      active: boolean;
      favIconUrl?: string;
    }
    function create(properties: { url?: string; active?: boolean; windowId?: number }): Promise<Tab>;
    function get(tabId: number): Promise<Tab>;
    function query(query: { groupId?: number; windowId?: number; active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function update(tabId: number, properties: { url?: string; active?: boolean }): Promise<Tab>;
    function remove(tabId: number | number[]): Promise<void>;
    function goBack(tabId: number): Promise<void>;
    function group(options: { tabIds: number | number[]; groupId?: number; createProperties?: { windowId?: number } }): Promise<number>;
    function ungroup(tabIds: number | number[]): Promise<void>;
    const onUpdated: Event<(tabId: number, change: { status?: string; url?: string; title?: string }, tab: Tab) => void>;
    const onRemoved: Event<(tabId: number) => void>;
    const onReplaced: Event<(addedTabId: number, removedTabId: number) => void> | undefined;
    const onActivated: Event<(info: { tabId: number; windowId: number }) => void>;
    /** Firefox only: a picture of any tab, a background one too (needs host permission for its page). A data: URL. */
    const captureTab: ((tabId: number, options?: { format?: 'jpeg' | 'png'; quality?: number; scale?: number; rect?: { x: number; y: number; width: number; height: number } }) => Promise<string>) | undefined;
  }

  export namespace tabGroups {
    interface TabGroup {
      id: number;
      title?: string;
      windowId: number;
      collapsed: boolean;
    }
    function get(groupId: number): Promise<TabGroup>;
    function update(groupId: number, properties: { title?: string; color?: string; collapsed?: boolean }): Promise<TabGroup>;
    function query(query: { title?: string; windowId?: number }): Promise<TabGroup[]>;
  }

  namespace debugger_ {
    interface Debuggee {
      tabId?: number;
    }
    function attach(target: Debuggee, requiredVersion: string): Promise<void>;
    function detach(target: Debuggee): Promise<void>;
    function sendCommand(target: Debuggee, method: string, params?: object): Promise<unknown>;
    const onDetach: Event<(source: Debuggee, reason: string) => void>;
    const onEvent: Event<(source: Debuggee, method: string, params?: object) => void>;
  }

  export { debugger_ as debugger };

  export namespace scripting {
    interface InjectionResult<T> {
      result?: T;
      frameId: number;
    }
    function executeScript(injection: { target: { tabId: number; frameIds?: number[] }; files: string[] }): Promise<InjectionResult<unknown>[]>;
    function executeScript<A extends unknown[], R>(injection: {
      target: { tabId: number; allFrames?: boolean; frameIds?: number[] };
      func: (...args: A) => R;
      args?: A;
      world?: 'ISOLATED' | 'MAIN';
      injectImmediately?: boolean;
    }): Promise<InjectionResult<Awaited<R>>[]>;
  }

  export namespace webNavigation {
    const onCommitted: Event<(details: { tabId: number; frameId: number; url: string }) => void>;
    const onDOMContentLoaded: Event<(details: { tabId: number; frameId: number; url: string }) => void>;
    const onErrorOccurred: Event<(details: { tabId: number; frameId: number; url: string; error: string }) => void>;
  }

  export namespace alarms {
    function create(name: string, info: { periodInMinutes?: number; delayInMinutes?: number }): void;
    const onAlarm: Event<(alarm: { name: string }) => void>;
  }

  export namespace storage {
    const session: {
      get(keys: string | string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    /** Kept on this computer until the extension is removed; only the extension's own pages and worker read it. */
    const local: {
      get(keys: string | string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    const onChanged: Event<(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void>;
  }

  export namespace action {
    const onClicked: Event<(tab: tabs.Tab) => void>;
    function setBadgeText(details: { text: string }): Promise<void>;
    function setBadgeBackgroundColor(details: { color: string }): Promise<void>;
    function setTitle(details: { title: string }): Promise<void>;
  }

  /** Chrome only (114 on): the side panel next to the page. */
  export namespace sidePanel {
    function setPanelBehavior(behavior: { openPanelOnActionClick: boolean }): Promise<void>;
    function getPanelBehavior(): Promise<{ openPanelOnActionClick?: boolean }>;
    function open(options: { windowId?: number; tabId?: number }): Promise<void>;
  }

  /** Firefox only: its sidebar, the same panel. Opening and toggling it needs a click of the person's. */
  export const sidebarAction: { open(): Promise<void>; close(): Promise<void>; toggle(): Promise<void>; isOpen(details: { windowId?: number }): Promise<boolean> } | undefined;
}

interface Navigator {
  userAgentData?: { brands: { brand: string; version: string }[] };
}
