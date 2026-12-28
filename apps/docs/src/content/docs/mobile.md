---
title: iPhone and iPad app
description: "Atelier for iPhone and iPad: a native app for your Atelier server. What it needs, how to sign in, what it does and where Code sessions run."
---

Atelier for iPhone and iPad is a native app for an [Atelier server](/self-hosting/). It is free in the App Store:
[Atelier: Your AI Workspace](https://apps.apple.com/app/atelier-your-ai-workspace/id6836083162).

## What it needs

- An iPhone or iPad with iOS or iPadOS 26 or later.
- An Atelier server on version 0.10.2 or later, or a desktop app with [Share on your
  network](/accounts/#settings--connection) on. The app reaches it over HTTPS, or over plain HTTP on your own network. It
  has no mode of its own without one of them: [models that run on the device](/local-models/#models-on-your-iphone-or-ipad)
  need a server to sign in to as well.

## Signing in

On the sign-in screen, enter your server's address, or pick it under **Found on your network**. Then use one of these:

- **Your username and password.**
- **Scan QR code.** On a computer where you are signed in, open **Settings › Account** and click the QR icon at the
  right of the **Profile** heading (**Pair mobile app**). The phone signs in as that account with nothing to type. See
  [Signing in a phone](/accounts/#signing-in-a-phone) for how long a code lasts and who may see it.
- **Use passkey or SSO in browser.** A page of your server opens, you sign in there with your password, a passkey or
  your identity provider, compare the code and approve the device.
- **I have an invite code**, where the server gives out invites.

The phone then shows under **Active sessions** in **Settings › Account** like any other sign-in, and ends with
**Revoke**, **Log out of all devices** or a password change.

## What it does

The app has your conversations and projects, attachments, [dictation](/dictation/), permission cards, your settings and
Customize. Admins also get the providers, models, users and server pages.

- **Code sessions run on a computer.** The phone shows and steers them; the folder is on a desktop app or a runner
  linked to the server.
- **Computer use.** A session's cards for using apps and for the mouse and keyboard can be answered from the phone when
  the card names the computer the session runs on. See [Computer use](/computer-use/).
- **Temporary chats.** A temporary chat's **⋯** menu has **Delete chat now** and **Keep chat**. See
  [Chat](/chat/#temporary-chats).
- **Co-op.** You can join a [co-op](/co-op/) session from an invite link.
- **On-device models.** **Settings › On-device models** downloads small models from Hugging Face onto the device. See
  [Models on your iPhone or iPad](/local-models/#models-on-your-iphone-or-ipad).
- **Share to Atelier.** In another app's share sheet, pick **Atelier**: the photo, file, link or text goes into a new chat
  with your question, without opening the app. *From app version 1.1 on.*
- **Widgets.** Ask for a [widget](/widgets/) in a chat and put it on the Home Screen or the lock screen. *From app version
  1.1 on.*

## Notifications

*From app version 1.1 on. Version 1.0, now in the App Store, doesn't have them yet.*

Turn them on in **Settings › General › Notifications**. The app then tells you, also when it is closed, when a chat asks
for your OK, has a question for you or has finished. This needs a server on version 0.11.0 or later that can reach the internet.

- **Allow and Deny.** Hold the notification to answer a permission from there. It is offered only when the notification
  shows all that would happen, such as one command, and never for something risky. The phone has to be unlocked.
- **Progress on the lock screen.** When you leave the app while a chat is at work, its progress stays on the lock screen and
  in the Dynamic Island until it is done.
- **Privacy.** Apple delivers them, through Atelier's relay at `push.atelierhq.dev`. The words are encrypted on your server
  and only your phone can read them. See [Privacy](/privacy/).

There is no Android app.
