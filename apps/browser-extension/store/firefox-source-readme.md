# Atelier for Firefox: source code

This is the source of the add-on, as it is in the Atelier repository (https://github.com/TheOriUHD/atelier, folder
`apps/browser-extension`, and the shared packages its side panel uses, `packages/protocol/src` and `packages/client/src`).
The add-on's `worker.js` and `panel.js` are these TypeScript files bundled by esbuild, unminified; `manifest.json`,
`sidepanel.html`, `panel.css` and `icon-128.png` are copied as they are.

## Build

Requirements: Node.js 20 or newer and npm (any operating system). Nothing else is downloaded.

```
npm install
npm run build
```

`npm install` installs the pinned versions in `package.json`: esbuild (the build), and zod and zustand (bundled into
`panel.js`: the message checks and the chat state the Atelier app uses too). `npm run build` runs
`node apps/browser-extension/scripts/build.mjs --firefox --store` and writes:

- `apps/browser-extension/out/firefox/`: the add-on's files (`manifest.json`, `worker.js`, `panel.js`, `sidepanel.html`,
  `panel.css`, `icon-128.png`)
- `apps/browser-extension/out/atelier-for-firefox-<version>.zip`: the same files as the uploaded package

`out/firefox/worker.js` and `out/firefox/panel.js` are byte for byte the ones in the uploaded package.

## What is in it

- `apps/browser-extension/src/worker.ts`: the background script: the native messaging connection to the Atelier
  desktop app, the add-on's own tabs and tab groups, and the calls it runs in them
- `apps/browser-extension/src/page.ts`: functions run in a page with `scripting.executeScript` to read its text and its
  links, buttons and fields
- `apps/browser-extension/src/page-input.ts`: clicks, typing, keys and scrolling inside a page (Firefox has no debugger
  for extensions)
- `apps/browser-extension/src/overlay.ts`: the orange glow and the one-line label shown in the tab the add-on works in
- `apps/browser-extension/src/keys.ts`: key names to key events
- `apps/browser-extension/src/sidepanel.html`, `panel.css`, `panel.ts`, `panel-view.ts`, `panel-link.ts`: the sidebar,
  a small chat client for the tab in front; its messages go through `worker.js` and the native messaging connection
- `packages/protocol/src/browser.ts`: the messages between the desktop app and the add-on
- `packages/protocol/src/*`, `packages/client/src/*`: the Atelier app's message types and chat state, used by the sidebar
- `apps/browser-extension/scripts/build.mjs`: the build

The same code is built for Chrome as Atelier for Chrome; the `--firefox` flag gives it Firefox's manifest (no `key`, no
`debugger` or `sidePanel` permission, `sidebar_action`, `background.scripts`, `browser_specific_settings`).
