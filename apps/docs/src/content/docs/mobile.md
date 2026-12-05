---
title: iPhone and iPad app
description: "Atelier for iPhone and iPad: a native app for your Atelier server. What it needs, how to sign in, what it does and where Code sessions run."
---

Atelier for iPhone and iPad is a native app for an [Atelier server](/self-hosting/). It is waiting for the App Store, so
you can't install it from there yet. Until it is, the web app works in a phone's browser.

## What it needs

- An iPhone or iPad with iOS or iPadOS 26 or later.
- An Atelier server it can reach over HTTPS, on version 0.10.2 or later, or a desktop app with
  [Share on your network](/accounts/#settings--connection) on. The app has no mode of its own without one of them,
  apart from [models that run on the device](/local-models/#models-on-your-iphone-or-ipad).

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

There is no Android app.
