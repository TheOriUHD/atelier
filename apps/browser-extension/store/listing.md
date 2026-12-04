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
other tabs stay yours: it never reads them and never takes the front of your screen. Its tabs stay open after a reply, for you to look at and for
the next question, and close when you delete the chat. You keep working while it works, and you can watch: the tab it
works in glows orange, and a label at the bottom left says what it is doing right now ("Reading page…").

How it works
• The assistant opens a page in its own tab, reads its text and its links, buttons and fields, and clicks, types, chooses
  from lists and scrolls by name.
• Everything it reads goes only to the Atelier desktop app on the same computer, through Chrome's native messaging. The
  extension makes no network requests of its own, has no analytics and loads no code from anywhere.
• It never types passwords or completes a purchase, and it asks in the chat before it accepts terms or sends anything.
  Permission rules you set in Atelier for the browser apply.
• While it acts in a page, Chrome shows a bar saying Atelier started debugging the browser; Cancel there stops it.

Requires the Atelier desktop app (macOS, Windows or Linux) from https://atelierhq.dev. Works in Chrome, Brave, Edge and
Arc.

**Homepage:** https://atelierhq.dev
**Support:** https://docs.atelierhq.dev/computer-use/#web-pages-atelier-for-chrome (contact@atelierhq.dev)

## Privacy practices

**Single purpose:** Lets the person use Atelier on the web: chat with the Atelier desktop app in the browser's side
panel about the tab they share from it, and let Atelier read and act in that tab and in tabs of the extension's own, for
tasks the person gives Atelier.

**Permission justifications:**

| Permission | Why |
|---|---|
| `nativeMessaging` | The extension's only connection: it talks to the Atelier desktop app on the same computer, which registers the native host `dev.atelier.browser`. |
| `tabs` | Opens its own background tabs, reads their title, address and loading state, navigates them and closes them when the task ends. Of the person's own tabs it uses only the one they share from the side panel (shown in the panel's header), and never closes it. |
| `sidePanel` | Shows Atelier's chat in Chrome's side panel when the person clicks the toolbar button. The panel's code highlighter runs WebAssembly, which is why the manifest's extension-page policy allows `'wasm-unsafe-eval'`; the extension loads no code from anywhere. Artifacts and visuals in a chat (pages the model wrote) are shown in sandboxed iframes whose pages the Atelier desktop app serves on `http://127.0.0.1`, as in its own window; they never run in the extension's pages. Dictating in the panel first opens the extension's microphone page in a tab, because a side panel can't show Chrome's microphone question. |
| `tabGroups` | Keeps each chat's tabs together in an orange group named after the chat, apart from the person's tabs. The tab the person uses the side panel in goes in such a group too ("Atelier", then the chat's name); it is taken out again if they close the panel without sending anything. |
| `debugger` | Sends trusted clicks, typing and scrolling to pages in its own tabs and takes screenshots of those tabs while they are in the background (the DevTools Protocol's Input and Page domains). Only in its own tabs and the tab shared from the side panel; Chrome shows its "started debugging" bar meanwhile. |
| `scripting` | Reads a page's text and its links, buttons and fields in its own tabs and the tab shared from the side panel, makes links there that would open a new tab open in the same tab, so nothing comes to the front, and shows the orange glow and the label with its current step in the tab it works in. |
| `webNavigation` | Notices a new page loading in one of its own tabs, to apply that same-tab rule and show the glow and the label again. |
| `storage` | Remembers which tabs are its own and which chat each shared tab belongs to (session storage, which the browser clears when it closes), so it keeps track after its service worker restarts. |
| `alarms` | Tries to reach the desktop app again once a minute while the app isn't running. |
| Host permission `<all_urls>` | The person can ask Atelier to work on any site; the extension acts only in tabs it opened itself and the one tab the person shared from the side panel. |

**Remote code:** No. All code is in the package.

**Data usage** (what was ticked): **Website content**, **Personally identifiable information**, **Financial and payment
information** and **Personal communications**: it reads the pages it works in, and a page the person is signed in to can
show their name and address, orders or messages, which go on to their model. Not ticked: health, authentication (it
never reads or types passwords), location, web history and user activity (it never watches the person's own browsing; the panel only shows the title of the tab
in front, and nothing leaves the browser until the person sends a message).

**Certifications:** all three: not sold or transferred to third parties outside the approved use cases (the page content
goes to the desktop app, and from there to the model provider the person chose, which is the extension's purpose); not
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
