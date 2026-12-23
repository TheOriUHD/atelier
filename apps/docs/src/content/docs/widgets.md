---
title: Widgets
description: Ask for a widget in a chat and put it on the Home Screen or lock screen of an iPhone or iPad, or on a Mac's desktop.
---

Say what you want to see, and Atelier makes a widget of it: a counter you tap, the weather where you live, the next bin
day, a chart of the last week. It stands on your Home Screen like any other widget, drawn with Apple's own controls.

*On iPhone and iPad from app version 1.1 on; on a Mac with macOS 14 or later, in the app from the release after 0.11.0 on.
Both need a server or desktop app of that release too.*

## Making one

Ask in a chat:

- "Make me a widget to track my push-ups, 100 a day, with buttons for +10 and +25."
- "A widget with the weather in Vienna, now and the next few hours."
- "Put the headlines from this morning's summary on my Home Screen."

Atelier tries every version in all sizes before it answers, and corrects what doesn't fit. The preview beside the chat
shows your widget as it stands: a tap there counts on your devices too. On an iPhone it stands in the chat itself. Tap it
for a page of its own, where you see it at every size and can say what should change right under it: the widget turns into
the new version in its place.

To change it from the chat, say so in the same chat ("bigger
numbers", "add a week view"): your devices take the new version by themselves, and what you counted stays.

When a chat shows that you come back to the same small thing day after day, a habit you report or a date you count down to,
Atelier may offer to make a widget of it. It does so once in a chat, at most every two weeks, and less often each time you
don't take it up.

Models that run with the **Light** prompt size don't make widgets.

A widget is an [artifact](/artifacts/), so it has versions and is listed on the **Artifacts** page.

## Placing it

No app may place a widget by itself; these steps are yours.

- **iPhone and iPad:** touch and hold an empty place on the Home Screen, tap **Edit**, then **Add Widget**, and choose
  **Atelier**. Swipe to the size you want. On the lock screen, hold it, tap **Customize** and choose from the small sizes.
- **Mac:** right-click the desktop, choose **Edit Widgets**, then **Atelier**.

It shows your newest widget. For another one, hold it (on a Mac, right-click it), choose **Edit Widget** and pick it
from the list. You can place several, each showing another widget.

## What a widget can do

- **Count and remember.** Buttons work right on the Home Screen, without opening the app and without a connection. What
  you tap is the same on all your devices; the latest change wins.
- **Get data from the web.** Your device loads it itself, over HTTPS, from the sites the widget names and no others. It
  sends no cookies or sign-ins, so sites that need an account or a key don't work this way.
- **Show what a chat found out.** Atelier can put content into a widget. Together with
  [scheduled work](/scheduled/) that also covers what a widget can't reach by itself, such as your calendar, your mail or a
  [connector](/connectors/): "every morning at 7, put my appointments into the widget".
- **Ask a model** for a few words, up to 30 times a day for each widget.

It can't scroll, take typed text, play sound, find your position, or move on its own.

## How often it is renewed

Apple decides when a widget is drawn again. One that loads data asks for it at most every 15 minutes, and in practice
often every 15 to 60. A tap shows at once.

Without a connection to your server a widget goes on with what it has. On a Mac it gets changes while the Atelier app is
open. When you sign out, the widgets' content is deleted from the device.
