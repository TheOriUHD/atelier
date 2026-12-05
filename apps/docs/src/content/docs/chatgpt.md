---
title: ChatGPT
description: How to use a ChatGPT subscription in Atelier with ChatGPT Plan, what it sends and what it risks, and what happened to ChatGPT Chat.
---

If you pay for ChatGPT, Atelier can use that subscription instead of an API key: **ChatGPT Plan** signs in the way OpenAI's
Codex does and talks to the backend Codex uses. That backend is not an API OpenAI documents for other programs, so it can
change or stop working.

:::caution
ChatGPT Plan is unofficial. If you need something that will not break without notice, use an API key
([OpenAI](/providers/#openai) or [Anthropic](/providers/#anthropic)) or a [local model](/local-models/).
:::

:::note[ChatGPT Chat was discontinued]
ChatGPT Chat, which drove the ChatGPT web page in a hidden window of the desktop app, was discontinued on 5 December 2026:
OpenAI merged ChatGPT's chat and work, so there is no free chat usage left for it to run on. Use ChatGPT Plan instead.
:::

## ChatGPT Plan

### Sign in

- **Desktop app:** **Settings › Admin › Providers › Add provider › ChatGPT Plan › Sign in with ChatGPT** opens your browser;
  after you sign in to ChatGPT there, the browser sends the result to Atelier on `localhost:1455` and the provider is added.
  The sign-in lasts 5 minutes. Port 1455 must be free (the Codex command-line tool uses it too).
- **Server (web):** the same button shows a one-time code and a link to OpenAI's verification page (auth.openai.com/codex/device).
  Enter the code and approve within **15 minutes**. If OpenAI asks, enable device code login in your ChatGPT security settings
  or ask your workspace admin.
- Sign-in is not offered once the provider is added. After an expiry, **Remove** the provider and add it again.

Atelier signs in on its own and does not read or share Codex's login: refresh tokens are single use, so two programs sharing
one login would sign each other out. The tokens are kept encrypted in Atelier's secret store and renewed shortly before they
expire. On a server, everyone who can use the provider uses the admin's plan.

### What you get

- **Models:** the list your account's backend gives for Codex clients, in its own order, with the reasoning levels it reports,
  the account's context window (else Atelier's catalog value, else 272,000 tokens) and vision. If the list cannot be read,
  Atelier shows the usual ids (`gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`,
  `gpt-5.5`, `gpt-5.4`, `gpt-5.4-mini`) with a warning.
- **Effort:** Low to Max as for any model. Max is sent as `xhigh`, the highest level of the Responses API, and a model Atelier
  knows is never sent a level it does not have. **Max output** and **Temperature** overrides have no effect: Atelier removes them
  from the request, because the backend refuses them.
- **The provider row** shows your email and plan, for example "you@example.com · Plus plan".
- **Usage windows:** in Chat and Code, the ring next to the composer opens a popover, **Plan usage limits**, with a bar and a reset time
  for the "5-hour limit" and the "Weekly limit", amber from 75% and red from 90%. Atelier reads them from your account the way
  Codex's status does (at most every 30 seconds), and each reply's headers update them. Before the first reply the popover may
  say "ChatGPT reports your usage with each reply: it shows after the next message."
- **Choose what the ring shows**: right-click the circle beside the composer and choose **Context window**, **5-hour limit**, or **Weekly limit**, depending on what your plan reports. The choice is remembered per provider on this device; if that window is unavailable, the ring shows context instead. Left-click still opens the details.
- **Pro plans** show as **Pro 100**, **Pro 200** or **Pro 500**, and only their weekly window, because those plans have no
  5-hour window.

<!-- screenshot: Code's context popover showing Plan usage limits for a ChatGPT Plan session -->

When your plan's limit is reached, the turn ends at once with "*Name* usage limit reached: …" rather than
retrying.

### What Atelier sends

Your conversation goes to `chatgpt.com/backend-api/codex` with your account's token and ID, an installation ID, and the client
name `atelier`; the sign-in itself uses the same public client ID Codex uses. The usage windows come from
`chatgpt.com/backend-api/wham/usage`. To list the newest models, Atelier also looks up the current version of OpenAI's Codex
package on the public npm registry (cached six hours; a built-in version is used if that fails). Removing the provider signs
you out and deletes the stored sign-in.

## Troubleshooting

| Message | What it means |
|---|---|
| "Sign in with ChatGPT in Settings › Admin › Providers." | Nobody is signed in. Remove the provider and add it again. |
| "Your ChatGPT sign-in has expired or was revoked. Sign in again." | The refresh token was refused for good. Remove the provider and add it again. |
| "Port 1455 is in use, probably by another sign-in (is the Codex CLI signing in?). Finish or close it and try again." | Another sign-in holds the callback port. |
| "The sign-in timed out. Start it again." | The 5 minute browser sign-in ran out. |
| "The device sign-in timed out after 15 minutes. Start it again." | You did not approve the code in time. |
| "ChatGPT could not start device sign-in. Try again." / "ChatGPT could not complete device sign-in. Start it again." | OpenAI's device endpoint refused or failed; check that device code login is enabled. |
| "ChatGPT did not sign you in (…)." | The sign-in page reported an error, given in the parentheses. |
| "This ChatGPT account has no plan to sign in with." | The account has no ChatGPT subscription. |
| "The account's model list could not be read, so the models shown are the usual ones." | A warning: the list moved or OpenAI was unreachable. |
