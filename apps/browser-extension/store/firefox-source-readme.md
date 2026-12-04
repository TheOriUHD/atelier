# Atelier for Firefox: source code

This is the source of the add-on, as it is in the Atelier repository (https://github.com/TheOriUHD/atelier): the
extension in `apps/browser-extension`, and the packages it builds from, `packages/protocol`, `packages/client` and
`packages/ui` (the Atelier app's interface, whose chat is the add-on's sidebar).

- `worker.js` is `apps/browser-extension/src/worker.ts` and what it imports, bundled by esbuild, unminified.
- `panel.html` and `assets/` are the sidebar: `packages/ui/panel.html` and `packages/ui/src/panel/main.tsx` with what
  they import (React, the app's chat), built by vite (`packages/ui/vite.panel.config.ts`), minified. `microphone.html`
  (`packages/ui/microphone.html`, `src/panel/microphone-page.ts`) is the page that asks for the microphone, which the
  sidebar can't do itself. Most of the files
  in `assets/` are the code highlighter's languages and themes and the diagram renderer's parts, each loaded only when a
  reply needs it.
- `manifest.json` is written by the build from `apps/browser-extension/manifest.json`; `icon-128.png` and `favicon.svg`
  are copied as they are.

## Build

Requirements: Node.js 22 or newer and pnpm 11.22.0 (`corepack enable`, or `npm install -g pnpm@11.22.0`), any operating
system.

```
pnpm install --frozen-lockfile
pnpm run build
```

`pnpm install --frozen-lockfile` installs exactly the versions in `pnpm-lock.yaml` (the repository's lockfile, with the
other parts of the repository left out). `pnpm run build` runs
`node apps/browser-extension/scripts/build.mjs --firefox --store` and writes:

- `apps/browser-extension/out/firefox/`: the add-on's files
- `apps/browser-extension/out/atelier-for-firefox-<version>.zip`: the same files as the uploaded package

Every file in `out/firefox/` is byte for byte the one in the uploaded package. (npm instead of pnpm installs the same
libraries in another layout, and vite then orders a few of its chunks differently: the code is the same, the file names'
hashes are not.)

## What is in it

- `apps/browser-extension/src/worker.ts`: the background script: the native messaging connection to the Atelier
  desktop app, the add-on's own tabs and tab groups, the calls it runs in them, and the sidebar's connection to the app
  (its messages go over the same native messaging connection)
- `apps/browser-extension/src/page.ts`: functions run in a page with `scripting.executeScript` to read its text and its
  links, buttons and fields
- `apps/browser-extension/src/page-input.ts`: clicks, typing, keys and scrolling inside a page (Firefox has no debugger
  for extensions)
- `apps/browser-extension/src/overlay.ts`: the orange glow and the one-line label shown in the tab the add-on works in
- `apps/browser-extension/src/keys.ts`: key names to key events
- `apps/browser-extension/src/panel-link.ts`: the messages between the sidebar and the background script
- `packages/ui/src/panel/`: the sidebar: the chat for the tab in front (`panel-app.tsx`), its connection through the
  background script (`link.ts`), pictures loaded from the desktop app over it (`blobs.ts`) and the microphone
  (`microphone.ts`); the rest of `packages/ui/src` is the app's interface it uses
- `packages/protocol/src`, `packages/client/src`: the messages between the desktop app and the add-on, and the chat's
  state the Atelier app keeps too
- `apps/browser-extension/scripts/build.mjs`: the build

The same code is built for Chrome as Atelier for Chrome; the `--firefox` flag gives it Firefox's manifest (no `key`, no
`debugger` or `sidePanel` permission, `sidebar_action`, `background.scripts`, `browser_specific_settings`).
