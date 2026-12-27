# Chrome Web Store listing

What goes into the Chrome Web Store's developer dashboard for Atelier for Chrome. Build the upload with
`pnpm --filter @atelier/browser-extension build:store` (`out/atelier-for-chrome-<version>.zip`, the manifest without its
`key`). Screenshots, the promo tiles and the icon are in `store/images/` (`node apps/browser-extension/store/render.mjs` draws them from `store/shots.html`).

## Store listing

**Name:** Atelier for Chrome (from the manifest)

**Summary** (from the manifest): Atelier in a side panel: chat about the tab you’re on and let Atelier work in it, or in
tabs of its own.

**Category:** Productivity › Tools. **Language:** English.

**Description:**

Atelier for Chrome connects your browser to Atelier, the AI workspace for your desktop, so the assistant can do things on
the web for you: look something up across a few sites, compare products, fill in a form you asked it to, or read a page
you're signed in to.

Click the Atelier button to open Atelier in Chrome's side panel, next to the page you're on, and ask about that page:
your first message shares that one tab with the chat, so Atelier can read it and, when you ask, act in it. Each tab keeps
its own chat in the panel, and the chats are ordinary Atelier chats you can go on with in the app.

For everything else it works in tabs of its own, in the background, in an orange tab group named after the chat. Your
other tabs stay yours: it never reads them and never takes the front of your screen. Tabs it only looked something up in close when it is done; one
with something in it for you, a filled cart or a form, stays open. You keep working while it works, and you can watch: the tab it
works in glows orange, a small orange cursor glides to each button it presses, and a label at the bottom left says what it
is doing right now ("Reading page…").

How it works
• The assistant opens a page in its own tab, reads its text and its links, buttons and fields, and clicks, types, chooses
  from lists and scrolls by name. It hovers, drags, swipes, uploads files you give it in the chat, and downloads
  the ones you ask for into the chat.
• Everything it reads goes to the Atelier desktop app on the same computer, through Chrome's native messaging, or, if
  you sign the browser in to your own Atelier server in its settings, to that server. The only other thing
  it loads is a file you ask it to download, from that site. It has no analytics and loads no code from anywhere.
• It never types passwords or completes a purchase, and it asks in the chat before it accepts terms or sends anything.
  Permission rules you set in Atelier for the browser apply.
• While it acts in a page, Chrome shows a bar saying Atelier started debugging the browser; Cancel there stops it.

Signed in to an Atelier server, the browser becomes one of your devices there: your Atelier sessions from your phone or
another computer can do web tasks in it, with no app running on this computer (a switch in its settings turns that off).

Requires the Atelier desktop app 0.10.16 or later (macOS, Windows or Linux) from https://atelierhq.dev, or an Atelier server to sign in
to. Uploads, downloads, dragging and tabs that close by themselves need a version newer than 0.11.1. Works in Chrome, Brave, Edge and Arc.

**Homepage:** https://atelierhq.dev
**Support:** https://docs.atelierhq.dev/computer-use/#web-pages-atelier-for-chrome (contact@atelierhq.dev)

## Privacy practices

**Single purpose:** Lets the person use Atelier on the web: chat with Atelier (the desktop app on the same computer, or
the person's own Atelier server) in the browser's side panel about the tab they share from it, and let Atelier read and
act in that tab and in tabs of the extension's own, for tasks the person gives Atelier.

**Permission justifications:**

| Permission | Why |
|---|---|
| `nativeMessaging` | Talks to the Atelier desktop app on the same computer, which registers the native host `dev.atelier.browser`. Its only other connection is the one the person sets up in the extension's settings: a WebSocket to their own Atelier server, signed in with a code they approve on that server (no permission needed; the server's address is typed by the person). |
| `tabs` | Opens its own background tabs, reads their title, address and loading state, navigates them and closes them when the task ends. Of the person's own tabs it uses only the one they share from the side panel (shown in the panel's header), and never closes it. |
| `sidePanel` | Shows Atelier's chat in Chrome's side panel when the person clicks the toolbar button. The panel's code highlighter runs WebAssembly, which is why the manifest's extension-page policy allows `'wasm-unsafe-eval'`; the extension loads no code from anywhere. Artifacts and visuals in a chat (pages the model wrote) are shown in sandboxed iframes whose pages the Atelier desktop app serves on `http://127.0.0.1`, as in its own window; they never run in the extension's pages. Dictating in the panel first opens the extension's microphone page in a tab, because a side panel can't show Chrome's microphone question. |
| `tabGroups` | Keeps each chat's tabs together in an orange group named after the chat, apart from the person's tabs. The tab the person uses the side panel in goes in such a group too ("Atelier", then the chat's name); it is taken out again if they close the panel without sending anything. |
| `debugger` | Sends trusted clicks, typing, dragging and scrolling to pages in its own tabs and takes screenshots of those tabs while they are in the background (the DevTools Protocol's Input and Page domains). When the person asks about a site they build, it also reads that page's console and requests and shows it in a phone's size (Runtime, Log, Network, Emulation). For a download the person asked for, it reads the file the click loads (Fetch, IO). Only in its own tabs and the tab shared from the side panel; Chrome shows its "started debugging" bar meanwhile. |
| `scripting` | Reads a page's text and its links, buttons and fields in its own tabs and the tab shared from the side panel, makes links there that would open a new tab open in the same tab, so nothing comes to the front, gives a page's file field the files the person asked to upload, takes a file the person asked to download, answers a page's alert or confirm that would block the tab while it acts, and shows the orange glow, its cursor and the label with its current step in the tab it works in. |
| `webNavigation` | Notices a new page loading in one of its own tabs, to apply that same-tab rule and show the glow and the label again. |
| `storage` | Remembers which tabs are its own and which chat each shared tab belongs to (session storage, which the browser clears when it closes), so it keeps track after its service worker restarts. Signed in to a server: that server's address, the browser's name, its sign-in token and a random installation id (local storage, until the person signs out). |
| `alarms` | Tries to reach the desktop app, and the server it is signed in to, again once a minute while they can't be reached. |
| Host permission `<all_urls>` | The person can ask Atelier to work on any site; the extension acts only in tabs it opened itself and the one tab the person shared from the side panel. |

**Remote code:** No. All code is in the package.

**Data usage** (what was ticked): **Website content**, **Personally identifiable information**, **Financial and payment
information** and **Personal communications**: it reads the pages it works in, and a page the person is signed in to can
show their name and address, orders or messages, which go on to their model. Not ticked: health, authentication (it
never reads or types passwords), location, web history and user activity (it never watches the person's own browsing; the panel only shows the title of the tab
in front, and nothing leaves the browser until the person sends a message).

**Certifications:** all three: not sold or transferred to third parties outside the approved use cases (the page content
goes to the desktop app or the person's own Atelier server, and from there to the model provider the person chose, which is the extension's purpose); not
used for purposes unrelated to the single purpose; not used to determine creditworthiness or for lending.

**Privacy policy URL:** https://docs.atelierhq.dev/privacy/#atelier-for-chrome

## Distribution

Public, all regions. Free.

## In the store

Item `efpchbhecdgeeadmefahpgidnfplajln` (publisher dashboard, account theoriuhd), submitted for review on 2026-11-13 as
0.1.0, non-trader, contact contact@atelierhq.dev. Its id is in `BROWSER_EXTENSION_IDS` in
`packages/protocol/src/browser.ts`, so the desktop app's native host lets the store build connect; the unpacked build
keeps its own id. Google reviews every update; 0.4.0 adds `sidePanel` (Chrome shows no warning for it), otherwise keep the permissions as
they are so updates stay on the quick review
(broad host access already means an in-depth review for the first one).

**0.6.0 (cursor, uploads, downloads, dragging, embedded pages, tabs that close by themselves):** no new permission and no new host
access. What changed for the review: `scripting` now puts one packaged script (`kit.js`) into its own tabs' frames, and
runs a few functions in the page's own world there, to give a file field its files, to take a file the page
hands out, and to answer a page's alert or confirm while it acts; no `downloads` permission: a file is fetched with the
host access it has; `debugger` also uses the Emulation, Runtime, Log and Network domains, only when the person's task
is about their own site's console, requests or phone layout, and Fetch and IO for a file the person asked to download. Update the description, and in **Permission
justifications** the rows for `debugger` and `scripting`. Test instructions as for 0.5.0; for uploads: attach a text
file in the chat and ask to put it on a page with a file field.

**0.5.0 (signing in to a server):** no new permission and no new host access; the settings page is `options_ui`. The
new network connection goes only to the server address the person types. **Test instructions** for the review (the
dashboard's "Test instructions" tab): sign in to `https://demo.atelierhq.dev` from the extension's settings
(**Options**) with the reviewer login from `~/atelier-ios-work/demo/creds.json` (never in this repo), approve the code on
the page that opens, then write a chat on the demo site in another browser or window and ask for a web task: it opens
in this browser. Without any server or app, the side panel says to sign in or install the app. Before submitting,
redeploy the demo server (`deploy/demo/`) with a release that has browser sign-in: it ran 0.10.2, which refuses it
("Update this Atelier server to sign in from the browser").
