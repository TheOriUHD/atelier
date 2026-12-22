---
title: Scheduled
description: Reminders, tasks that run by themselves, and watches that tell you when something changes.
---

Atelier can do things later, by itself, and tell you. Ask in a chat or a Code session:

- "Remind me at 6 to call the dentist."
- "Every morning at 7, sum up the news on AI, the markets and politics."
- "Tell me when these headphones drop below 80 €."

A card in the reply shows what was scheduled and when it runs next. Its menu changes, pauses, runs or deletes it. **Scheduled** in the Chat sidebar lists everything, with a few ideas to start from and **New** to set one up by hand.

## The three kinds

| Kind | What it does |
|---|---|
| **Reminder** | Notifies you at its time. No model runs. It also leaves a line in the chat you asked in. |
| **Task** | The assistant does what you wrote, with the tools of a chat, and you get the result. |
| **Watch** | The assistant checks again and again and only speaks up when there is something to tell. A check that finds nothing leaves no trace in the chat. |

Each task or watch has a chat of its own, made at its first run. Later runs go into the same chat, so the assistant knows what it told you last time, and you can answer there.

A watch for something that changes (a score, a price, a parcel) shows the **latest value** on its card, with a line of how it developed once there are a few. The card in the chat updates itself, and the watch ends by itself when the thing is over.

## Questions that come back

After a quiz with wrong answers, **Ask me these again** keeps the missed questions. They return after 1, 3, 7, 16, 35 and 80 days; a wrong answer starts that question over. When some are due, you get one notification a day, between 9 and 21 o'clock, and practice them on the Scheduled page. No model runs for this.

## When

Once, every day, on some weekdays, on a day of the month, or at an interval. Times are your own, from the device you use, and stay the same when the clocks change. A monthly day that a month doesn't have falls on its last day. Tasks run every 15 minutes at most, watches every 5, and one person can have 50 active items.

## Notifications

- **Atelier in front:** a message inside the app.
- **Desktop app in the background:** a system notification.
- **A browser with Atelier closed:** turn on **Settings › General › Notify this device when Atelier is closed**, on each device. The server must be reached over HTTPS. On an iPhone or iPad, add Atelier to the Home Screen first and open it from there.
- **The iPhone and iPad app** (version 1.1): it rings for your **reminders** by itself, also when closed: tap **Remind me on this device too** on a reminder's card once. With its [notifications](/mobile/#notifications) on (app version 1.1), results of tasks and watches reach it closed, too.

A pushed notification travels through the browser maker's push service (Google, Mozilla or Apple), encrypted so that only your browser can read it.

## What it may do while you are away

A task follows the same [permissions](/permissions/) as a chat. If something needs your approval, it waits and notifies you. A task can't schedule more tasks. It counts toward your [usage limits](/accounts/#usage-limits) like any message.

After five failed runs in a row it pauses itself and tells you why.

## When Atelier isn't running

Scheduled work runs where your chats run. On a server that is always on, it always runs. In the desktop app without a server, it runs while Atelier is open and the computer is awake.

What was missed runs once when Atelier is back: reminders always, tasks if they are less than six hours late. A later one waits for its next time.

To repeat a prompt inside a session you are working in, use [`/loop`](/loops/).
