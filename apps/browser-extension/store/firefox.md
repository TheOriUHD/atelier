# addons.mozilla.org listing: Atelier for Firefox

What goes into addons.mozilla.org (AMO) for Atelier for Firefox, and how to submit it. Build the upload and its source
package with `node apps/browser-extension/scripts/build.mjs --firefox --store`:

- `apps/browser-extension/out/atelier-for-firefox-<version>.zip`: the add-on
- `apps/browser-extension/out/atelier-for-firefox-<version>-source.zip`: the source AMO's reviewers build it from
  (`pnpm install --frozen-lockfile && pnpm run build` gives every file of the add-on byte for byte; `store/firefox-source-readme.md` is its README)

Screenshots: `store/images/firefox-1.jpg`, `firefox-2.jpg`, `firefox-3.jpg` (1280×800; `node apps/browser-extension/store/render.mjs`
draws them from `store/shots.html`). The icon is the manifest's `icon-128.png`.

## The manifest, and why

- `browser_specific_settings.gecko.id`: `atelier@atelierhq.dev`, the id the desktop app's native messaging host allows
  (`FIREFOX_EXTENSION_ID` in `packages/protocol/src/browser.ts`). It must not change, or the app stops reaching it.
- `strict_min_version` `140.0`: 139 brought tab groups to extensions, 140 the built-in data consent.
- `data_collection_permissions.required`: `websiteContent`, `personallyIdentifyingInfo`, `financialAndPaymentInfo`,
  `personalCommunications`. The add-on sends the pages it works in to the desktop app (native messaging counts as
  transmission in AMO's policy), and from there they go to the model the person chose; such pages can show a person's
  details, payments and messages. Firefox shows these in the install prompt. (The same four were ticked for Chrome.)
- Permissions: the Chrome build's without `debugger` (Firefox has none for extensions: input happens inside the page)
  and `sidePanel`; Firefox's `sidebar_action` (no permission) shows the same panel, and the toolbar button toggles it.

## Submit (the steps)

1. Sign in at https://addons.mozilla.org/developers/ (the account that should own the add-on; the developer agreement
   once, if AMO asks).
2. **Submit a New Add-on** › **On this site** (listed, reviewed by Mozilla) › Firefox (desktop) only, not Android.
3. **Upload** `atelier-for-firefox-<version>.zip`. AMO runs its validator; it should pass with no errors.
4. **Source code**: answer **Yes** (the worker is bundled) and upload `atelier-for-firefox-<version>-source.zip`.
5. Fill in the listing with the fields below (name, add-on URL, summary, description, categories, support, license,
   privacy policy), add the three screenshots, and paste the **Notes to reviewer**.
6. **Submit Version**. The status shows **Awaiting review**; AMO emails when it is approved. Listed add-ons are reviewed
   by people, which can take from a day to a couple of weeks for a new add-on with these permissions.

Keep the add-on URL `atelier-for-firefox`: the desktop app's Settings and profile menu link to
`https://addons.mozilla.org/firefox/addon/atelier-for-firefox/`.

## Listing

**Name:** Atelier for Firefox

**Add-on URL:** `atelier-for-firefox`

**Summary** (from the manifest, 250 characters at most): Atelier in a side panel: chat about the tab you’re on and let
Atelier work in it, or in tabs of its own.

**Description:**

Atelier for Firefox connects your browser to Atelier, the AI workspace for your desktop, so the assistant can do things on
the web for you: look something up across a few sites, compare products, fill in a form you asked it to, or read a page
you're signed in to.

Click the Atelier button to open Atelier in Firefox's sidebar, next to the page you're on, and ask about that page: your
first message shares that one tab with the chat, so Atelier can read it and, when you ask, act in it. Each tab keeps its
own chat, and the chats are ordinary Atelier chats you can go on with in the app.

For everything else it works in tabs of its own, in the background, in an orange tab group named after the chat. Your
other tabs stay yours: it never reads them and never takes the front of your screen. Tabs it only looked something up in close when it is done; one
with something in it for you, a filled cart or a form, stays open. You keep working while it works, and you can watch: the tab it
works in glows orange, a small orange cursor glides to each button it presses, and a label at the bottom left says what it
is doing right now ("Reading page…").

How it works
• The assistant opens a page in its own tab, reads its text and its links, buttons and fields, and clicks, types, chooses
  from lists and scrolls by name. It hovers, drags, swipes, uploads files you give it in the chat, and downloads the ones
  you ask for into the chat.
• Everything it reads goes to the Atelier desktop app on the same computer, through Firefox's native messaging, or, if
  you sign the browser in to your own Atelier server in its settings, to that server. The only other thing
  it loads is a file you ask it to download, from that site. It has no analytics and loads no code from anywhere. Its
  source is public.
• It never types passwords or completes a purchase, and it asks in the chat before it accepts terms or sends anything.
  Permission rules you set in Atelier for the browser apply.
• Clicks and typing happen inside the page. Almost every site takes them; a few that need real input (some editors
  and anti-bot checks) may not, and the assistant tells you then.

Signed in to an Atelier server, the browser becomes one of your devices there: your Atelier sessions from your phone or
another computer can do web tasks in it, with no app running on this computer (a switch in its settings turns that off).

Requires the Atelier desktop app 0.10.16 or later (macOS, Windows or Linux) from https://atelierhq.dev, or an Atelier
server to sign in to. Uploads, downloads, dragging and tabs that close by themselves need a version newer than 0.11.1.

**Categories:** Other; Tabs

**Homepage:** https://atelierhq.dev

**Support email:** contact@atelierhq.dev

**Support site:** https://docs.atelierhq.dev/computer-use/#atelier-for-firefox

**License:** Custom: PolyForm Noncommercial License 1.0.0, https://polyformproject.org/licenses/noncommercial/1.0.0/
(free for noncommercial use; the same as the Atelier app, https://docs.atelierhq.dev/license/)

**Privacy policy** (AMO takes the text; the same is at https://docs.atelierhq.dev/privacy/#atelier-for-firefox):

Atelier for Firefox lets the Atelier desktop app work in web pages for you. It works only in tabs it opened itself (an
orange tab group named after the chat), and in the one tab of yours you share with a chat by writing in its sidebar. It
never closes that tab.

What it reads: the text, links, buttons and fields of a page in those tabs, and a picture of it, when the assistant asks.
It doesn't read your other tabs, your history or your bookmarks. The sidebar shows the title and icon of the tab in front
and sends nothing until you write a message.

Where that goes: to the Atelier desktop app on the same computer, through Firefox's native messaging (a local program
the app registers; no network port). The app adds it to your conversation, so it reaches the AI model provider you chose
in Atelier, like any other tool result. That is why Firefox asks you to allow website content, and the personal details,
payment information and messages such pages can show, when you add it: the add-on can't work without it. When you dictate
in the sidebar, the microphone's sound goes the same way to the app, which turns it into words, only while you dictate.

Signed in to a server: only if you sign the browser in to an Atelier server in the add-on's settings, the same goes to
that server directly, over a WebSocket to the address you entered, with the sign-in the server gave it. Your sessions on
that server can then use this browser from your other devices, unless you turn that off in the add-on's settings.

Files: when you ask for an upload, the file you named goes to that website and nowhere else. When you ask for a download,
the add-on fetches that file from its site, with your sign-in there, and passes it on like a page it reads.

What it sends itself: nothing else. Apart from such a file, the add-on makes no other network requests, carries no
analytics and loads no code from anywhere. An artifact or visual in a sidebar chat is shown in a sandboxed frame from the Atelier app on the same
computer (127.0.0.1), as in the app's own window, or from the server's own address when the sidebar chats there.

What it stores: the numbers of its own tabs, its chats' tab groups and which chat a shared tab belongs to, in the
browser's session storage, which Firefox
clears when it closes. Signed in to a server: the server's address, this browser's name, its sign-in token and a random
id for this installation, in the add-on's local storage until you sign out.

Your sign-ins: pages in its tabs load with your browser's cookies, so the assistant can see what you see there when you
are signed in. It never types passwords or completes a purchase, and it asks before it accepts terms or sends anything.

Contact: contact@atelierhq.dev

**Screenshots and captions:**

1. `firefox-1.jpg`: Atelier works in web pages for you, in tabs of its own: the tab it works in glows and says what it is
   doing.
2. `firefox-2.jpg`: What you see in Atelier meanwhile: the steps, the page it is on, and the answer.
3. `firefox-3.jpg`: Your tabs stay yours: only its own tabs, in a group named after the chat.

**Version notes (0.3.0):** The first version for Firefox.

**Version notes (0.4.0):** Atelier in Firefox's sidebar: the toolbar button opens a chat about the tab you're on, which
shares that tab with the chat so Atelier can read it and act in it. Each tab keeps its own chat, with pictures,
artifacts, visuals and dictation as in the app. Needs an Atelier desktop app that knows the panel.

**Version notes (0.5.0):** Sign the browser in to your Atelier server in the add-on's settings: it becomes one of your
devices there, your sessions from other devices can do web tasks in it, and the sidebar chats on the server when the
desktop app isn't running. No new permissions.

**Version notes (0.6.0):** Atelier has a cursor of its own that glides to what it presses. It can upload files you give it
in the chat, download files into the chat, drag and drop, hover, right-click, set dates and sliders, wait for something to appear, and work in embedded
pages. Tabs it only looked something up in close when it is done. No new permissions.

## Notes to reviewer

Atelier for Firefox is the browser side of the Atelier desktop app (https://atelierhq.dev, source:
https://github.com/TheOriUHD/atelier, folder apps/browser-extension). It does nothing on its own: it connects through
native messaging to the host `dev.atelier.browser`, which the Atelier desktop app (0.10.16 or later) registers for
Firefox, and runs the calls the app sends, only in tabs it opened itself and in a tab the person shares from its sidebar.
The sidebar (panel.html, assets/) is the Atelier app's own chat interface (React, built by vite): its messages go over the
same native messaging port to the desktop app, which refuses from it anything about the account, settings, keys and
folders. Pictures in a chat come over that port too (the app sends their bytes; the sidebar shows them from blob: URLs).
Artifacts and inline visuals (pages the model wrote) run in iframes with sandbox="allow-scripts" whose pages the desktop
app serves on http://127.0.0.1:<port>/, the same pages and policy as in the app's own window: an extension page may not
run their inline scripts, and they carry no data (the sidebar posts each artifact into its frame). microphone.html is the
add-on's own page that asks for the microphone, opened in a tab when the person first dictates in the sidebar (the
sidebar can't show Firefox's question); the sound goes to the desktop app over native messaging, only while dictating.
Without the app it retries the connection once a
minute and does nothing else.

Since 0.6.0 one packaged script (kit.js, built from src/kit) goes into the frames of its own tabs the first time it is
needed there; it reads the page, acts in it and draws the cursor. A few functions (src/main-world.ts) run in the page's own
world: to give a file field files the person asked to upload, to take a file the person asked to
download when the page hands it out itself, and to answer an alert or confirm while the add-on acts.

Since 0.5.0 it can also sign in to the person's own Atelier server (options.html, the add-on's settings page, built from
the same interface): the person types the server's address, the add-on asks the server for a code over a WebSocket
(`/api/ws`), opens the server's own page where the person, signed in there, approves the same code, and keeps the token
it gets in storage.local. With it the add-on links to `/api/devices/link` on that server (the token goes in the
WebSocket's subprotocol list, as a browser WebSocket can't send headers) and answers the same calls as from the desktop
app; the server lets that sign-in do only what the sidebar may. Nothing is contacted until the person types an address,
and signing out (or removing the browser on the server) forgets it.

To try it with a server (no install): open the add-on's settings (Add-ons › Atelier for Firefox › Options), sign in to
https://demo.atelierhq.dev with the reviewer login given in the review's notes field, approve the code on the page that
opens, then write a chat on https://demo.atelierhq.dev in another window and ask "Open example.com and tell me what the
page says": the add-on opens the page in a background tab of this browser.

To try it with the app: install Atelier from https://atelierhq.dev/download/ (0.10.16 or later; until 0.10.16 is out, set Settings › System ›
Update channel to Beta), turn on Settings › Computer use › Enable computer use, add a model provider, then ask in a chat "Open example.com and
tell me what the page says". The add-on opens a background tab in an orange group named after the chat, reads the page,
and the answer comes back in the app.

Permissions:
- nativeMessaging: its connection to the Atelier desktop app on the same computer (its only other connection is the
  person's own Atelier server, once they sign in to it in the settings page)
- tabs, tabGroups: opens its own background tabs, groups them per chat, reads their address and title, closes them;
  shows the title of the tab in front in the sidebar, and uses that tab only once the person shares it by writing there;
  that tab goes in an orange group ("Atelier", then the chat's name), taken away again if the sidebar closes before a
  message was sent
- scripting: reads a page's text and elements in its own tabs, does clicks and typing there, shows the orange glow and
  the label with its current step, and keeps links that would open a new tab in the same tab
- webNavigation: notices a new page loading in one of its own tabs, to apply that same-tab rule and show the glow again
- storage: remembers which tabs are its own and which chat a shared tab belongs to (session storage); signed in to a
  server, that server's address, the browser's name, its token and a random installation id (local storage)
- alarms: tries to reach the desktop app, and the server it is signed in to, again once a minute while they can't be
  reached
- host access to all sites: the person can ask Atelier to work on any site; the add-on acts only in tabs it opened

Data: page content (and dictation's sound) leaves the browser only to the desktop app over native messaging, or to the
Atelier server the person signed it in to (declared in data_collection_permissions); the add-on has no other network
requests, analytics or remote code. The only addresses outside the add-on it loads are the desktop app's artifact pages
on 127.0.0.1, or the signed-in server's, in sandboxed frames.

Linter: addons-linter 10.17.0 gives 0 errors and 16 warnings: 15 are inside libraries of the sidebar (React's innerHTML for
dangerouslySetInnerHTML, lodash's and cytoscape's `Function('return this')`, zod's check for whether `Function` is
allowed, the markdown parser's entity decoder, mermaid's diagram rendering); one is that
data_collection_permissions needs Firefox for Android 142 (the add-on is for desktop Firefox: it needs native
messaging).

Source: worker.js is the TypeScript in the attached source package bundled by esbuild 0.28.2, not minified. The sidebar
(panel.html and assets/) is the Atelier app's interface (packages/ui) built by vite 8.3.4, minified; most files in
assets/ are the code highlighter's languages and the diagram renderer's parts, loaded only when a reply needs them. Build
with `pnpm install --frozen-lockfile && pnpm run build` (Node 22 or newer, pnpm 11.22.0): every file in
`apps/browser-extension/out/firefox/` is then identical to the upload. The README in the package says what each part is.