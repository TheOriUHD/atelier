# Atelier for Chrome / Firefox signed in to a server (design sketch)

Status: **agreed and built 2026-12-04** (unreleased; extension 0.5.0). The owner took the proposals below, with the routing rule changed (see
"Which browser a server session uses").

## What the owner asked for

- The extension keeps working as today: **used by the desktop app on the same computer** (native messaging). Nothing
  about that path changes.
- New: the extension can **sign in to an Atelier server by itself**, with no desktop app on that computer. Not a
  standalone mode: there is always a server or a desktop app behind it.
- Both at once: signed in to a server **and** used by the local desktop app, each over its own connection.
- On the server it is **a real device of the account**: listed in Settings › Account › Devices as "Atelier for Chrome"
  (or Firefox), with its own sign-in that can be removed there.
- **Any of the account's sessions on that server can use it**, from any machine: an agent on the server can do a web
  task in the browser of another of the person's computers.

## How it fits what exists

| Piece | Today | Reused for this |
|---|---|---|
| Sign-in without typing a password into the client | `auth.terminalStart` / `auth.terminalPoll` + the server's `/link` page (the CLI, §25) | The extension's server sign-in, unchanged flow |
| A machine lending things to a server | Device link, `/api/devices/link`, frames `hello` / `req` / `res`, service `browser`, op `browser` (§21) | The extension speaks the device link itself, lending only `browser` |
| Devices in the account | `devices.register`, `account.devices`, `account.removeDevice` | The extension registers as its own device |
| Which device's browser a server session uses | `computerDevice(session, 'browser')`: the folder's device, else where the person last wrote, else any | Replaced by a browser choice that isn't tied to the folder (below) |
| The side panel's chat | Over native messaging to the desktop, which relays to its backend (or its server) | Also directly to the server, over the same RPC WebSocket a web window uses |
| What the panel may not call | `panelMayCall` denylist, enforced by the desktop | Enforced by the server too, for sign-ins of the new client kind |

## The three ways the extension can be connected

```
 A. Desktop only (today)            B. Server only (new)               C. Both (new)

 Chrome ──native msg── Desktop      Chrome ──wss── Server              Chrome ──native msg── Desktop (local or server mode)
                         │                                                   └──wss── Server
                      backend
```

- **A** is unchanged.
- **B**: the worker keeps one WebSocket to the server: the device link (lends `browser`). While a side panel is open it
  also opens an RPC WebSocket for that panel's chat.
- **C**: both connections run side by side. Calls from either side are served; each side only ever sees the tabs of its
  own chats (the worker already keys tabs by chat; it will key them by *(connection, chat)*).
  - If the desktop is in **server mode on the same server and account**, the browser would be offered twice (directly
    and through the desktop). The server keeps one: every extension install has an `installId`, the desktop reports the
    `installId`s it relays in its device link `hello`, and the server prefers the direct link for the same install.

## Signing in (extension → server)

1. Extension settings page (a new `options.html`, also reached from the panel's ⋯ menu): **Sign in to an Atelier
   server**, enter the address (`https://atelier.home`).
2. The extension calls `auth.terminalStart` with `deviceName` (default "Chrome on macOS"; renamable; if the desktop
   app is connected over native messaging it supplies the computer's name, e.g. "Chrome on Philipp's MacBook Pro") and
   `platform: "chrome-extension"` / `"firefox-extension"`.
3. It opens `<server>/link?code=…` in a tab. The person, signed in there with their browser cookie, sees the code and
   the device and approves (existing page, existing rules).
4. `auth.terminalPoll` gives the token once. It is kept in `storage.local` (extension-only; Chrome and Firefox don't
   encrypt it at rest, which is the same as the browser's own cookies). Signing out (here or by removing the device in
   the account) revokes it.

A new `ClientKind` **`extension`** marks these sign-ins, so the server can:

- apply the panel's denylist itself (no account, settings, providers, keys, folders, terminals, git, plugins);
- show them as "Atelier for Chrome" in Account › Sign-ins and Devices.

## Transport details that differ from the desktop

- **No custom headers on browser WebSockets.** The device link today takes `Authorization: Bearer` plus device headers,
  which a browser WebSocket can't send. **As built:** the token and device go in the WebSocket's **subprotocol list**,
  `['atelier', 'atelier.auth.<base64url JSON {token, device}>']` (`packages/protocol/src/ws-auth.ts`), accepted only
  from extension origins; the server answers with the plain `atelier` protocol. This replaced the sketched first-frame
  auth: nothing reaches the backend before the sign-in is known, and no deadline is needed. The header path stays for
  the desktop. The install id travels in the link's `hello` (`extension.installId`).
- **Origin.** `/api/ws` refuses cross-origin upgrades today (cookie protection). Upgrades from `chrome-extension://` and
  `moz-extension://` origins are accepted **token-only: cookies on them are ignored**, so no extension can ride a
  person's web session. (Firefox's extension origin is random per install, so it can't be an allowlist; Chrome's could
  be pinned to the store id.)
- **Keeping the worker alive.** Chrome (116+) keeps a service worker alive while its WebSocket exchanges messages within
  30 s; the device link pings every 10 s, which fits. Firefox's background page is an event page; whether an open
  WebSocket keeps it from being suspended must be checked in a spike first (fallback: the alarm already reconnects
  every minute, so the device would blink offline between calls). **This is the main technical risk.**
- **Panel files and artifacts through a server**: pictures load from `<server>/api/blobs/<sha>` with the token
  (`fetch` with `Authorization`, then an object URL: the same `blobs.ts` with another loader). Artifacts and inline
  visuals frame the server's own `/artifact-runtime/` and `/inline-visual.html` (as the web app does), so no local page
  is needed.

## Which browser a server session uses

Today the browser follows the session's folder device, which is wrong once browsers are separate devices. The owner's
rule: **whichever connection a request came from, the person's own device's browser first, then the others, smoothly**:
no error and no question when several are online. In order:

1. **A browser the model named** (`browser` on the call, from the person saying "on my work laptop"), if online.
2. **The browser the session is already working in**, if online (a task keeps its tabs in one browser).
3. **The browser on the person's own device**: the device the person's latest message came from (the side panel's
   browser itself; a desktop app's computer, whose browser is either relayed by that desktop or signed in directly
   and known to sit on that computer, see "Same computer" below).
4. **Any other of the person's browsers online**, most recently used first.

Only when none is online does the call fail ("No browser of yours is connected …"). The Browser tool gets
`action: "browsers"` (lists the person's online browsers, marking the one in use) and an optional `browser` field, for
when the person asks for a particular one; nothing requires the model to use them.

**Same computer.** A browser signed in directly is its own device. When that extension is also connected to the
desktop app on its computer, the desktop tells it its device id, and the extension says so in its link `hello`
(`hostDeviceId`): the server then knows that browser sits on that computer and treats it as "own device" for messages
from that desktop.

Only the session owner's browsers are ever offered; co-op guests get none.

The session shows where it works: the existing "Working in Chrome" line names the device ("in Chrome on Work laptop"),
and so do the tab group and the overlay label in that browser.

## Consent on the browser's own computer

Another machine driving this browser is new, and the person may not be sitting at it. Proposal:

- At sign-in, a switch **"Let your Atelier sessions on other devices use this browser"**, on by default (that is the
  point of signing in), changeable in the extension's settings at any time. Off: the browser serves only the panel's own
  chats.
- While a session from elsewhere works in it: the toolbar icon shows a badge, the tabs are in the chat's orange group
  with the glow and label as today, and **Stop** in the extension settings / panel ends that session's use.
- The same limits as today: only Atelier's own tabs and a tab the person shared; never passwords or purchases; terms and
  sends asked first (those prompts appear in the session, wherever the person is).

## What changes where

**Protocol** (`packages/protocol`)
- `ClientKind` + `extension`; device platforms `chrome-extension`, `firefox-extension`.
- Device link: subprotocol auth; an extension's `hello` carries `extension: { installId, browser, hostDeviceId?, remote }`,
  a desktop's `browserInstalls: [installId]` (the extensions it relays).
- Browser tool input: `action: "browsers"`, optional `browser` on calls.
- `DeviceSummary.kind` (`desktop` / `mobile` / `cli` / `extension`) for the account page.

**Server / core** (`apps/server`, `packages/core`)
- `/api/devices/link` and `/api/ws`: extension origins, token-only, subprotocol auth; `/api/health` says
  `extensionProtocol: 1` (an older server is refused with "Update this Atelier server to sign in from the browser").
- Panel denylist enforced for `extension` sign-ins (same list as the desktop's, one place in protocol).
- Browser routing as above, replacing `computerDevice(…, 'browser')`; `installId` de-duplication.
- Account page: extension devices with their own icon and "Remove" (revokes the token, closes the link).

**Extension** (`apps/browser-extension`)
- `installId` in `storage.local`.
- Server connection in the worker: sign-in, token, device link client (reusing the call handler native messaging
  uses), reconnect with backoff, status.
- `options.html`: server address, sign in / out, the "other devices" switch, status of both connections.
- Tabs keyed by connection + chat.
- Panel: a **"Chats on"** choice in ⋯ when both a desktop and a server are available (default: the desktop if it is in
  server mode on that same server, else the server for a server-only setup, else the desktop); a direct RPC transport
  to the server next to the native-messaging one.
- Manifest: no new permissions (host access already covers the server; `storage`, `alarms` exist).

**Desktop** (`apps/desktop`)
- Tell the extension the computer's name and whether the desktop is itself signed in to a server (so the panel's choice
  can default sensibly).
- Report relayed `installId`s in the device link `hello`.

## Order of work

1. **Spike**: Firefox background lifetime with an open WebSocket; Chrome service worker with the 10 s ping over an
   hour. Decides whether B works in Firefox without blinking.
2. Protocol + server: client kind, origins, subprotocol auth, denylist on the server, device kind. Unit tests.
3. Extension sign-in + device link + options page. e2e: server only, no desktop app, a server session reads and types
   in a page in that Chromium.
4. Browser routing + Browser tool `browsers` / `browser`. e2e: **two Chromium profiles signed in as two devices**, a
   session on the server works in the one it was told to, and lists both.
5. Panel straight to the server (chat, pictures, artifacts). e2e: panel chat with no desktop app running.
6. Both at once (C), including the desktop in server mode on the same server: one browser offered, not two.
7. Firefox for all of the above; docs, privacy texts (a new place data goes: the server, directly), store notes
   (reviewers need a test server account), CHANGELOG.

## Decisions (owner, 2026-12-04)

1. Remote use: **on by default** after signing in, switchable in the extension's settings.
2. Panel "Chats on" when the desktop is in local mode and the extension is also signed in to a server: **the desktop**.
3. Naming: "Chrome on <computer>" when the desktop app says the computer's name, else "Chrome on macOS" until renamed.
4. Older servers: refused with "Update this Atelier server to sign in from the browser", no fallback.
5. Store review: a test account on demo.atelierhq.dev.
6. Routing: own device's browser first, then the others, without errors or questions (above).

## Spike results (2026-12-04)

- **Firefox 160**, MV3 background page with a WebSocket the server pings every 10 s: Firefox suspends the page 30 s after
  it starts **even with the socket busy**; the 1-minute alarm brings it back, so it was online 30 s of every 60.
  `"persistent": true` is ignored. **Calling any extension API on each ping (`runtime.getPlatformInfo()`) keeps it
  alive**: no drop in 150 s across five idle windows. The worker does that on every device-link ping, in both browsers.
- Firefox's default MV3 policy has `upgrade-insecure-requests`, which turns `ws://` into `wss://`; the add-on's own
  `extension_pages` policy (already set for the panel) avoids that, so an `http://` server on the LAN works.

## As built (2026-12-04)

- Firefox's event page stays alive with the open link: each ping is answered after a `runtime.getPlatformInfo()` call,
  and the alarm reconnects within a minute otherwise. Checked in a real Firefox (`e2e/browser-server-firefox.desktop.spec.ts`).
- A desktop app's windows on a server are now known by the device they registered (`devices.register`), so "the
  computer you write from" works for the desktop app too, not only the extension (`heard` in backend.ts). Before this,
  messages from a desktop on a server never set it, and computer use fell back to the folder's device or the last used.
- On a server the desktop app relays its browser only while its **Computer use** is on (unchanged); the extension's own
  sign-in has its own switch instead.
- Tests: `packages/core/src/workspaces/browser-device.test.ts` (routing, de-duplication), the backend tests "Atelier for
  Chrome and Firefox signed in to a server by themselves" (gate, refusals, named and own-device routing, one browser
  for a desktop relay plus its direct link, removal signing out), `apps/browser-extension/src/server-link.test.ts`, and
  real browsers: `e2e/browser-server.desktop.spec.ts` (Chromium, no app), `e2e/browser-panel.desktop.spec.ts` (the
  same Chrome through its desktop app and signed in by itself: one browser, the computer's own) and
  `e2e/browser-server-firefox.desktop.spec.ts`.
