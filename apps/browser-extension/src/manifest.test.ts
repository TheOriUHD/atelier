import { describe, expect, it } from 'vitest';
// @ts-expect-error: the build script is plain JavaScript.
import { firefoxManifest } from '../scripts/build.mjs';

import manifest from '../manifest.json' with { type: 'json' };

const chrome = manifest as Record<string, unknown> & { permissions: string[] };

describe('the side panel in each browser’s manifest', () => {
  it('Chrome: the toolbar button and the side panel, with the permission it needs', () => {
    expect(chrome.side_panel).toEqual({ default_path: 'panel.html' });
    expect(chrome.action).toMatchObject({ default_title: 'Open Atelier' });
    expect(chrome.permissions).toContain('sidePanel');
    expect((chrome.description as string).length).toBeLessThanOrEqual(132);
    // The panel's code highlighter runs WebAssembly; nothing else is loosened.
    expect(chrome.content_security_policy).toEqual({ extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" });
  });

  it('Firefox: the same page as its sidebar, without Chrome’s keys and permissions', () => {
    const firefox = firefoxManifest(chrome) as Record<string, unknown> & { permissions: string[] };
    expect(firefox.sidebar_action).toEqual({ default_panel: 'panel.html', default_title: 'Atelier', default_icon: chrome.icons, open_at_install: false });
    expect(firefox.side_panel).toBeUndefined();
    expect(firefox.key).toBeUndefined();
    expect(firefox.permissions).not.toContain('sidePanel');
    expect(firefox.permissions).not.toContain('debugger');
    expect(firefox.action).toEqual(chrome.action);
  });

  it('both: the settings page, where the browser signs in to an Atelier server', () => {
    expect(chrome.options_ui).toEqual({ page: 'options.html', open_in_tab: true });
    expect((firefoxManifest(chrome) as Record<string, unknown>).options_ui).toEqual(chrome.options_ui);
  });
});
