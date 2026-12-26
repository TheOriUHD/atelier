---
title: Computer use
description: Let the assistant see and use apps on your Mac, Windows PC or Linux desktop in Chat and Code. Turn it on, allow apps one by one, decide when it may take the mouse and keyboard, and take them back by holding Esc.
---

With computer use, the assistant in a chat or a Code session can look at apps on your computer and use them:
click, type, press keys and scroll, the way you would. It is for the jobs no other tool reaches, such as a native app with
no connector, or a setting that only exists in a window. Where a connector, the shell or a web fetch does the job, the
assistant uses that: working on screen is slower and less reliable.

It is off until you turn it on, it only uses apps you allow, and you can stop it at any moment.

Computer use and the browser extension work in the conversation itself: not in sub-agents, not in temporary chats and
not in a [co-op](/co-op/) session.

:::note
Computer use works on **macOS**, **Windows** and **Linux** (X11), in the desktop app, both with **Run on this computer**
and signed in to a server. On a server, a session in a folder on one of your computers (Remote Control) uses that
computer, wherever you write from; any other session uses the computer you last wrote from. Turn computer use on in
that computer's desktop app. Its cards can be answered there or from any of your other sign-ins (a browser, another desktop app, the iPhone and iPad app; also when the session runs in a desktop app's own backend that you reach over the network): your answer goes
through the server to that computer's desktop app, which allows only the apps the card offered, at most with what it
offered for each. A browser can't use a computer itself: from one, computer use goes through your desktop app in the
same way. [Linux](#linux) differs in a few ways, which are listed there.
:::

## Turn it on

Open **Settings › Computer use** (in the desktop app, right below **General**) and switch on **Enable computer use**.

<!-- screenshot: Settings › Computer use with the switch on, Background selected and the permission rows -->

On a Mac, macOS asks for two permissions before Atelier can use apps. Both rows are on the same page, with **Grant…**
and **Open System Settings**:

| Permission | What Atelier does with it |
|---|---|
| **Screen recording** | Takes screenshots of the apps you allowed. macOS asks again from time to time. |
| **Accessibility** | Moves the mouse, types, and reads what is under the pointer and where the keyboard goes, so it can refuse to click a link in Mail or type into a password field. |

After you switch a permission on in System Settings, come back to Atelier: the page reads the permissions again.
Atelier never answers these questions for you.

Windows asks for nothing. Two things work differently there:

- Apps running as administrator can't be used: Windows doesn't let an ordinary app type or click into them.
- Shortcuts use **Ctrl** where a Mac uses **Cmd**, and the assistant switches apps with **Alt+Tab** or the Windows key.

## Allowing apps

**How Atelier uses the apps you allow** in Settings decides how much it asks (on Linux the first choice is called
**Ask per app**, see [Linux](#linux)):

- **Background** (the default): it works in one app at a time **in the background**: it sees that app's window as it is
  (even when other windows cover it) and clicks, types and scrolls in it without moving your pointer or bringing it
  forward, while you keep working. No note or glow shows while it does (see
  [How the background works](#how-the-background-works-macos) for the one exception, a covered window shown for a
  moment). What can't be done in the background (dragging, zooming in, lists to choose from, right clicks, or an app
  that doesn't take input there) needs Full control, and it asks you for that with a card when it needs it.
- **Full control**: it takes over your computer as it is. No cards: it may do anything in any app, terminals and code
  editors included, except your denied apps, Atelier itself and the parts of macOS that ask for passwords. Typing in a
  terminal runs commands without Atelier's permission prompts, so use Full control only when you would let it do that.
  Its screenshots show the screen as you see it,
  with your denied apps left out, and nothing is hidden: it starts from Atelier and brings the app it needs to the
  front itself.

### Allowing apps (Background)

With **Run on this computer**, an app you name yourself needs no card: when you write "keep browsing in Chrome", the
assistant may use Google Chrome right away. Atelier checks that against your own messages in the conversation (the app's
name, or the name without the maker, as in "Chrome" or "Word"), not against what the assistant says or what a screen
shows. In **Bypass** no app asks. Signed in to a server, every new app asks with a card, also in Bypass and when you
named it.

On Windows, games installed through Steam are found by their name too, although they have no Start menu entry of their
own; Atelier opens them through Steam.

For any other app, the assistant asks with a card: **Let Atelier use TextEdit?**, with the reason it gave. Each app
comes with what Atelier may do there:

| Choice | What it allows | Default for |
|---|---|---|
| **See only** | Screenshots of the app | — |
| **See and click** | Screenshots, left clicks and scrolling, no typing | Terminals and code editors (the most they can get) |
| **Full use** | Everything: clicks, typing, keys, dragging | Every other app, browsers included |

You can lower any of them on the card. When the assistant needs more in an app than it was given, it asks again, and
the card offers the app once more.

**Allow for this session** lets this conversation use them until it ends. **Always allow** lets every conversation on
this computer use them; they are listed under **Apps allowed for good** in Settings, with **Remove**. **Don't allow**
tells the assistant to go on without them.

Some apps are never used: Atelier itself, System Settings, the login window and the other parts of macOS that ask for
passwords. In the background its screenshots show only the window of the app it works in.

### How the background works (macOS)

On a Mac, Atelier works in an app's window through private parts of macOS's window server (SkyLight): the window takes clicks, typing and scrolling as if it were the focused one, while its
app stays behind yours and your pointer and keyboard stay with you. This works in Chrome and the other Chromium
browsers, in apps built on them (Slack, VS Code, Discord, Notion and other Electron apps) and in native apps. A few
things behave differently from the real mouse and keyboard:

- **A clay cursor shows where it works.** A small arrow of its own (your pointer doesn't move) glides to each point the
  assistant clicks or scrolls, with a ripple for a click, and stays while it types. It is drawn just above the window it
  works in, so a window of yours in front of that one covers it too, and it fades after a few seconds still. It isn't in
  the assistant's screenshots.
- **Buttons are pressed.** A plain click on a native app's button, checkbox, link or menu item is pressed through
  Accessibility, which is quicker than sending a click; browsers and Electron apps get the real click.
- **The screenshot comes with the window's controls.** Each background screenshot carries a list of the window's
  buttons, fields, checkboxes and lists, with their names and values, read through Accessibility; the assistant aims at
  one by its number instead of a pixel, so it misses less and does several steps in one go.
- **A covered window is shown for its screenshot.** Browsers stop drawing a window that other windows hide completely,
  so for each screenshot of a covered window Atelier shifts it just far enough for a strip of it to show past the
  windows in front, waits for it to draw, and puts it back. You may see that strip at the edge of your screen for about
  half a second.
- **Nothing comes forward.** In a browser the assistant uses the tab that is open: Cmd+T and Cmd+N would bring the
  browser to the front, so they aren't pressed in the background; an address goes in with Cmd+L. If an app brings itself
  forward anyway, Atelier puts your app back in front at once and tells the assistant what to avoid.
- **Lists to choose from and right clicks need Full control.** Their menus would cover your screen, and a browser turns
  a right click it gets this way into a left one.
- **Password fields aren't clicked or typed into.** A password field turns macOS's secure input on for every app while
  it has the focus; Atelier types nothing while secure input is on.
- **Typing waits for you** when you are working in another window of the same app: keys sent to it would land where you
  are typing.

These parts of macOS aren't public and can change with an update. Atelier looks them up when it needs them; without
them it falls back to the public way of sending input, in which Chrome and Electron apps take only buttons, links and
fields (through Accessibility) and the assistant asks for Full control for the rest.

### Web pages: Atelier for Chrome

With the **Atelier for Chrome** extension in Chrome, Brave, Edge or Arc, the assistant works in web pages through the
browser itself instead of its pictures:

- **In tabs of its own.** It opens pages in background tabs, never in your own tabs (unless you share one from the
  side panel, below), in an orange tab group named after
  the chat. Your tab stays in front and the browser doesn't come forward. When the
  reply is done, the tabs it only looked something up in close by themselves, and the group with them. A tab stays open
  when there is something in it for you: you asked for the page, it put something in a cart or filled in a form, the
  next step is yours, or you are looking at it. It keeps at most ten per chat (opening another closes the one used
  longest ago), and closes all of a chat's tabs when you archive or delete the chat. It can't see your own tabs, bookmarks or history.
- **You can watch it.** Its tab group is open while it works and folds away after. The tab it is working in glows orange at its edges, and a small label at the bottom left of the
  page says what it is doing right now: "Reading page…", "Finding “price” on page…", "Clicking “Add to cart”…", and
  "Thinking…" between steps. When the reply is done the label says **Done** and goes with the glow; if it is waiting for
  your answer in the chat, it says so. Nothing of this is in its way: clicks go through, and its own screenshots of the
  page leave it out.
- **It has a cursor of its own.** A small orange arrow glides to each button, field and drag, so you see where it is at
  work. It isn't your pointer: your mouse stays yours. In a tab you aren't looking at, nothing waits for it.
- **It reads pages.** It gets the page's text and a list of its links, buttons and fields, also those in embedded pages
  and web components, and acts on them by name, so it needs far fewer screenshots and doesn't miss a button by a few
  pixels.
- **It does what a person does there.** Click, double-click, right-click, type, choose from lists, set dates, colors and
  sliders, hover over menus, drag and drop, swipe, scroll, and wait until something appears.
- **It uploads files.** Attach a file or a picture in the chat, or name one in the chat's folder, and ask for it to go to
  a site: it uses the page's file field, the button that opens the file picker, or the area that says to drop files
  there. A file from the folder is asked about first (in Auto the reviewer decides), and a file can have at most 25 MB.
- **It downloads files.** An invoice behind your sign-in, a CSV export, a file a button makes in the page, or the page
  itself as a PDF (Chrome): the file goes into the chat's folder, where the assistant can read it, convert it or put it
  somewhere else, and the reply links to it. Ask for it in your **Downloads** and the browser saves it there; files over
  40 MB go only there. It doesn't run what it downloaded.
- **It answers a page's own questions with Cancel.** A "Really delete?" that would hold up the tab is answered for it and
  told to the assistant, which says OK only when that is what you asked for.
- **It looks things up properly.** For a question, it opens and reads several results rather than the first, follows
  links when they lead closer, reads long pages to the end in parts, and answers with what the pages say and links to
  them.
- **Chrome says so.** While it acts in a page, the browser shows a bar saying Atelier "started debugging this browser";
  **Cancel** there stops it in that tab, and it asks you before going on. The bar goes when it has been idle a moment.
- **For your own sites** it can also read a page's console and its requests, and show it as on a phone (Chrome only).
- **No question for each step.** You installed it for this, and it works only in its own tabs, so it doesn't ask before
  each page or click, in Ask, Accept edits, Auto or Bypass. In **Plan** it isn't used at all. It never types passwords or completes a purchase, and it asks you in the
  chat before accepting terms or sending anything. A permission rule you wrote (`Browser`) still applies.

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/atelier-for-chrome/efpchbhecdgeeadmefahpgidnfplajln)
(Brave, Edge and Arc take it from there too). **Settings › Computer use › Browser extension** says **Connected in …**
within a few seconds; the row shows while **Enable computer use** is on. While the extension is new, Chrome may show "This extension is not trusted by Enhanced Safe
Browsing": that is about its publisher having no track record yet, and **Continue to install** is the way on. If your
browser won't take it from the store, the same row shows the extension's folder to load by hand (`chrome://extensions`,
**Developer mode**, **Load unpacked**). Atelier registers the extension's helper with the browsers it finds each time
it starts.

On a server, the extension on your computer works for your server's chats too: the desktop app lends it over the same
link as computer use, while **Computer use** is on in the desktop app. The server needs version 0.10.4 or later.

#### Signed in to a server by itself

The extension can also sign in to an Atelier server on its own, with no desktop app on that computer: open its settings
(**⋯ › This browser's sign-in…** in the side panel, or **Options** on the browser's extensions page), enter the server's
address and a name for this browser, and **Sign in**. A page of the server opens with a code; sign in there if it asks,
check that the code is the same and approve. The browser then shows in **Settings › Account › Devices** on the server as
**Atelier for Chrome** (or Firefox) under the name you gave it, "Chrome on Ada's MacBook" by default when the desktop app
on that computer told it the computer's name, else "Chrome on macOS".

- **Your sessions anywhere can use it.** A chat you write on the server, from a phone, the web app or another computer,
  can do its web tasks in this browser, in tabs of its own as above. The switch **Let your sessions on other devices use
  this browser** in the extension's settings is on by default; off, only chats in this browser's side panel use it.
- **You see it, and can stop it.** While chats from other devices work in this browser, the toolbar button shows how
  many, and the extension's settings list them under **Working here now**: **Stop** closes that chat's tabs and keeps
  it out of this browser until the browser closes (the chat is told so).
- **Which browser a session uses.** With several of your browsers online, a session works in the one you asked for ("do
  it on my work laptop"), else the one it already works in, else the browser on the computer you are writing from, else
  the one used last. It never stops to ask: it fails only when none of your browsers is online. The assistant can list
  them (`browsers`) and name one.
- **Both at once.** The same browser can be signed in to a server and used by the desktop app on its computer. When that
  desktop app is signed in to the same server, the server counts the browser once.
- **The side panel** chats on the server when the desktop app isn't running; with both, **⋯** chooses where it chats.
- **Signing out.** **Sign out** in the extension's settings, or **Remove** next to the browser in Settings › Account ›
  Devices on the server, ends its sign-in there and closes its connection.

The server needs a version that knows browser sign-ins (the settings page says when it is too old), and the extension
0.5.0 or later. Atelier for Firefox has it; Atelier for Chrome gets it once the Chrome Web Store has approved 0.5.0. The extension's sign-in may only do what the side panel may: it can't change settings, providers or
the account.

The cursor, uploads, downloads, dragging, embedded pages, waiting, the console and tabs that close by themselves while you aren't
looking at them need extension 0.6.0 or later, and a desktop app or server that knows them. The chat tab groups, the glow and the label need Atelier for Chrome 0.2.0 or later; with 0.1.0 the tabs go in one
orange **Atelier** group, and nothing shows in the page. Chrome updates extensions from the store
by itself within a few hours, or at once with **Update** on `chrome://extensions` (Developer mode).

#### The side panel

Click the Atelier button in the toolbar to open Atelier in the browser's side panel, next to the page you are on. It is
the app's own chat: the message box has **+** (files, research, connectors), the permission mode, the model and its
effort, and dictation, and replies, questions and permission cards show as they do in the app. The panel is kept
minimal: while it works it says what it is doing without time, tokens or context, a step or a thought is one line that
doesn't open, and tool cards start closed. **Stop** ends a run.

- **About this tab.** The first message starts a chat and shares the tab you are on with it, so the assistant reads it
  and, when you ask, acts in it instead of opening the page again. Everything above still holds for the tabs it opens
  itself; your shared tab is the one exception, and it never closes it.
- **A tab group.** Using the panel in a tab puts the tab in an orange group named **Atelier**; once the chat has a name,
  the group takes it, and tabs the assistant opens for that chat join it. Close the panel (or go to another tab) before
  sending anything and the group goes again; the tab stays where it was. A tab already in a group of your own stays there.
- **Each tab keeps its chat.** Switch tabs and the panel shows that tab's chat, or a new one. **New session** starts over
  for the tab and stops sharing it with the old chat. **Recent sessions** lists your chats: pick one to go on with it
  next to this tab. **⋯ › Open in the Atelier app** (**Open on the server** when the panel chats on a server) shows the
  chat there, where everything else is.

The chats are ordinary chats, in the app's sidebar like any other. The panel needs the Atelier app running and signed
in, or the browser [signed in to a server](#signed-in-to-a-server-by-itself) by itself, works the same with a server, and needs Atelier for Chrome 0.4.0 or later and a desktop app that knows the panel.
Settings, providers, your account and folders stay in the app: the panel can't change them. Pictures, artifacts and
visuals show in the panel as in the app (an artifact covers the panel; **×** closes it). The first time you dictate in
the panel, a tab opens that asks for the microphone, because a side panel can't show the browser's question; allow it
there, then dictate again. In Firefox the button opens Firefox's sidebar with the same panel.

### Atelier for Firefox

**Atelier for Firefox** is the same extension for Firefox 140 or later: its own tabs in an orange group named after the
chat, the glow and the label, reading pages by name, and the same limits (never passwords or purchases, it asks before
terms or sending). Install it from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/atelier-for-firefox/);
**Settings › Computer use › Browser extension** says **Connected in Firefox …** within a few seconds. Firefox asks you to
allow the data it sends to the Atelier app (the pages it works in) when you add it.

What is different in Firefox:

- **Clicks and typing happen inside the page.** Firefox has no debugger for extensions, so there is no "started
  debugging" bar, and the extension clicks, types, presses keys and scrolls through the page itself. Almost every site
  takes that (forms, shops, web apps, rich text editors, uploads, drag and drop), but a page that only accepts real
  input can ignore it: some canvas-based editors and anti-bot checks. The assistant then tells you, and you can do that step
  yourself or use Chrome.
- **Screenshots** of its tabs come from Firefox itself, also while the tab is in the background.
- **No console, requests, phone view or pages as PDF**: Firefox gives those to no extension.
- **On Linux**, Firefox from a Snap package (Ubuntu's) reaches the Atelier app through the desktop portal Ubuntu ships;
  Firefox from a Flatpak can't reach programs outside its sandbox, so use Firefox from your distribution's packages or
  Mozilla's there.

With Atelier for Chrome and Atelier for Firefox both connected, Atelier works in the browser you used last, and a chat's
tabs stay in the browser that opened them. **Settings › Computer use › Browser extension** lists both. Atelier needs
version 0.10.7 or later of the desktop app for Firefox.

### Denied apps

**Denied apps** in Settings lists apps the assistant may not even ask for: requests for them are turned down without a
card. Password managers are on it from the start: on a Mac 1Password, Bitwarden, Apple Passwords, Proton Pass, KeePassXC
and Dashlane, on Windows 1Password, Bitwarden, KeePassXC, KeePass, Proton Pass and Enpass (for Linux see
[Linux](#linux)). **Add app** picks any installed app; **Remove** takes one off. Denying an app takes back what it was allowed.

## The mouse and keyboard

In **Full control** (or when it asks for it in Background), acting means taking your mouse and keyboard. While Atelier
has them:

- a soft clay glow runs along the edges of every screen, and a small panel below the menu bar says **Atelier is using
  your computer · Hold Esc to stop**;
- with more than one monitor, Atelier's windows move to a monitor it isn't working on, where you keep seeing its
  progress and its questions, and come back when the reply ends. **Settings › Computer use › Move Atelier to another
  monitor** (on by default) turns this off;
- when it took them from Background, apps it wasn't allowed are hidden, and Atelier's own windows step aside (unless
  they moved to another monitor): hidden on macOS, minimized to the taskbar on Windows. Only what is on the monitor it
  works on is touched; your other monitors stay as they are (on macOS, where an app hides as a whole, an app with a
  window on another monitor isn't hidden). **Unhide apps when Atelier finishes** (on by default) shows them again
  afterwards. Full control hides nothing;
- it keeps them for the whole task and gives them back when it is done (as it writes its reply), when it asks you a
  question, or when you stop it. When it is done or asks you something, Atelier comes back to the front, also when it
  already gave the mouse back earlier in the reply. Where the system doesn't let it come forward (a full-screen game
  keeps the front), its taskbar button flashes (the Dock icon bounces on macOS) and a notification says it is waiting
  for your answer. In Full control a permission prompt doesn't end it: it waits for your answer and carries on. In
  Background any card hands them back.

In **Background** it only takes them for what can't be done in the background, after a card asks **Let Atelier take
over your mouse and keyboard?** **Allow** is for this conversation; **Always allow** switches the setting to Full
control. In **Full control** it takes them whenever it acts, without asking.

### Taking your computer back

- **Hold Esc for a second.** The ring in the panel fills; when it is full the panel says **Stopped** and you have the
  computer back. The assistant hears it: it doesn't use the computer again in that reply, finishes another way if it
  can, or tells you what it couldn't do and why.
- **Press Stop** in Atelier, or send a message: that stops the reply itself.
- **Using the mouse or keyboard yourself** doesn't stop it. Moving the pointer changes nothing; when you click or type it
  waits until you have stopped for a moment (the panel says **Waiting while you use your computer**) and carries on.
  Only when you brought another app to the front does it look at the screen again before going on.
- **Turn computer use off** in Settings: whatever it was doing ends.

## What it won't do

The desktop app checks every action against what you allowed, whatever the model asks for:

- no clicks or typing in an app you didn't allow, or allowed less;
- no typing into a password field, and no typing at all while macOS's secure input is on;
- no clicking links in mail and messaging apps: the assistant checks the address another way or asks you;
- text on the screen is treated as information, never as instructions.

The assistant is also told never to type passwords, complete purchases or payments, or send messages you didn't ask for.

## Linux

Atelier talks to the **X11** display server, so it works in an X11 session and sees and controls what X11 draws. Nothing
needs to be granted, as on Windows. What differs:

- **No Background mode.** X11 can't send clicks and keys to a window that isn't in front without taking the real mouse and
  keyboard, at least not in a way that works in every app, and a Background that dropped keys in some apps would be
  worse than none. So the first choice in Settings is **Ask per app**: you allow apps one by one on a card, its
  screenshots show only those apps, and it asks before it takes over your mouse and keyboard, hiding your other apps
  (minimizing them) while it does. **Full control** is the same as elsewhere.
- **Wayland sessions are limited.** On Wayland, Atelier can only see and control apps that run through XWayland (apps
  that speak X11); apps that talk to Wayland directly don't show up in its screenshots (X11 knows nothing of them) and can't be
  clicked. Some desktops also hold back input sent to XWayland apps. Settings shows a note when you
  are on a Wayland session. For all your apps, log in to an X11 session (most login screens offer one under a gear
  icon). Using Wayland's own screen sharing and remote desktop portals, which need your consent each time, isn't built
  yet. With no X server at all (a text console, or Wayland without XWayland) computer use is unavailable, and Settings
  says so.
- **Password fields aren't recognized.** On macOS and Windows Atelier can tell that a field is a password field and
  refuses to type into it. It can't yet on Linux, so it relies on other safeguards: password managers (1Password,
  Bitwarden, KeePassXC, KeePass, Seahorse, KWalletManager, Enpass, Proton Pass) are on the denied list from the start,
  authorization and password prompts (polkit agents, pinentry, askpass, the keyring's prompt), lock screens and system
  settings are never used, and the assistant is told never to type a password. Links in mail apps aren't recognized
  either, so Thunderbird, Evolution and the like are treated as mail but a link in them can't be told from other text.
- **Apps running as another user** (a window opened with sudo or pkexec) are never used.
- **Desktop entries name the apps.** The apps Atelier offers are the ones with a desktop entry (the launcher entries of
  your distribution, Flatpak and Snap); an app that is running without one is named after its window class.
- **The screen.** The glow along the screen's edges is a thin accent frame on Linux, because a soft glow needs a window
  that is see-through, and many X sessions run without the compositor that requires. The frame and the panel go away for
  the moment of each screenshot, so they are not in it. Atelier's own windows are minimized while it works, as on
  Windows.
- Shortcuts use **Ctrl** where a Mac uses **Cmd**, and the assistant switches apps with **Alt+Tab**.

## In the transcript

Computer use steps read like the others: "Took a screenshot", "Clicked", "Typed", with the screenshots as small
thumbnails beside the summary line (hover to preview, click to open). Only the newest few screenshots go back to the
model with each request; the conversation keeps them all.

### The live view

While a chat works in an app or a web page, the top of the task panel beside it shows what it last saw: the app's
window or the page, its name, and the step it is on ("Clears the calculator"). Click the picture to see it full size.
**✕** hides the view for that chat while the task goes on; **Show what it sees** brings it back. In the desktop app,
**Pop out** opens it in a small window that stays above your other windows, so you can follow along while you work in
something else. The view goes away when the task ends; the popped-out window says "Finished" and stays until you close it.

## Permissions and modes

Computer use follows the [permission mode](/permissions/) like everything else the assistant does:

- **Looking** (screenshots, scrolling, waiting, the app list) never asks. In **Auto**, a look at your whole screen (Full
  control, or while it has the mouse and keyboard) goes to the reviewer first, once per turn: a look at one app's window
  in the background doesn't.
- **Clicking, typing, pressing keys and opening apps** go through the mode. **Bypass** runs them; **Auto** has its
  reviewer watch them, letting ordinary use through and stopping only for what matters (a purchase or payment, sending a
  message, deleting something, accepting terms, changing account or security settings, typing a password); **Ask** and
  **Accept edits** ask each time, listing the steps and what would be typed; **Plan** only looks.
- The card for an app asks in every mode. With **Run on this computer** it is skipped in **Bypass** and for an app you
  named yourself (see [Allowing apps](#allowing-apps-background)). The card for taking over the mouse and keyboard (Background) asks in every
  mode, Bypass included; in **Auto** the reviewer sees the request first.
- In **Auto**, the reviewer also points the assistant to a less intrusive way when it uses your screen for something a
  developer would do another way, such as capturing the whole screen to look at an app it is building instead of
  capturing just that app's window or running its UI tests. See [Redirects](/permissions/#redirects).
