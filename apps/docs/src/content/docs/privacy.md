---
title: What leaves your machine
description: Every network connection Atelier makes, what each one sends, and whether you can turn it off.
---

Every network connection Atelier makes, by feature. "Backend" means the computer running Atelier's backend: your own
computer with **Run on this computer**, or your server. Rows that cost tokens or contact third parties are in bold.

This page is about the app. What the project's websites (atelierhq.dev, these docs and the update feed) process is in
the [Datenschutzerklärung](https://atelierhq.dev/datenschutz/) (German): only what serving a page needs, no analytics,
no cookies of their own.

| Feature | What is contacted | What is sent | Can I turn it off |
|---|---|---|---|
| **Model providers** | The address of each provider you added: for example `api.anthropic.com`, `api.openai.com`, `api.mistral.ai`, `openrouter.ai`, `opencode.ai`, `api.githubcopilot.com`, `chatgpt.com`, or your own Ollama, llama.cpp, Basalt, Radiance or LM Studio server | The system prompt, the conversation, tool definitions, **tool results** (file contents and command output the agent read), attachments, your memory and instructions, and your key or token in a header | Not adding a hosted provider. Local servers on your own network send nothing outside it. |
| **Small-model jobs** | The small model's provider (without one, the chat's own) | Titles, compaction summaries, memory updates, suggested next messages and answers about fetched pages: the content of those conversations or pages | Choose the small model in **Settings › Admin › Models**; memory switches in **Settings › Memory** |
| **Auto mode review** | The provider of the session's own model | Your last 10 messages, the arguments of the last 30 tool calls (plain lookups such as Read and Grep left out), and the call to judge. No tool results. | Use another permission mode |
| **Decision models** | The server that has the decision model: your own Ollama, LM Studio or llama.cpp server (used by itself when it has one), or a service an admin added (`api.typesafe.ai`, `api.decisionmodels.io`, another System One server). A hosted provider's paid model only when an admin chose it by name. | What the Auto mode reviewer gets (your last 10 messages, the last 30 actions, the call to judge), web search queries, the end of a reply (up to 2,000 characters), parts of a conversation when memory decides whether anything is worth keeping, and what the assistant passes to the Decide tool | **Settings › Admin › Decision models**, or `decisions.enabled: false` in `settings.json` |
| **End-of-turn check and `/goal`** | The provider of the session's own model | The end of the conversation and what you asked, in one more request when a turn that used tools ends: in Code and in every chat that isn't temporary, outside Plan mode. With `/goal`, after every turn until the goal is reached. | `ATELIER_FINISH_CHECK=off` on the backend turns the check off; `/goal clear` ends a goal |
| **Image, video and sound generation** | The address of each media provider you added: for example `api.openai.com`, `generativelanguage.googleapis.com`, `api.bfl.ai`, `api.stability.ai`, `queue.fal.run`, `api.replicate.com`, `api.elevenlabs.io`, or your own ComfyUI or other local server. For a hosted result, also the address the service names for it. | The prompt, the input images you or the model chose from the conversation, and your key | Not adding a media provider in **Settings › Admin › Media** |
| Provider health and model lists | Each enabled provider | A request for its model list and status. No conversation. At start, when a provider is added or edited, on **Test connection**, and when you recalculate models in **Settings › Admin › Models**. While someone is signed in, also by itself: a server on your computer or network every 30 seconds, a hosted provider every 5 minutes (and when a request uses it, at most every 100 seconds), one that can't be reached every 10 to 30 seconds. Not for ChatGPT Plan, Claude Plan and GitHub Copilot. | Disable or remove the provider |
| Detecting local servers | `localhost` ports 11434 (Ollama), 8080 (llama.cpp, Basalt), 8000 (Radiance) and 1234 (LM Studio) on the backend's own machine | A plain request; nothing leaves the machine | It runs when you open **Settings › Admin › Providers** or the first-run model step |
| **Web search** (built in) | `duckduckgo.com` (the html and lite pages), `search.brave.com`, `www.bing.com`, and when those don't answer, in turn, Startpage, Mojeek, Qwant, Yahoo, Yandex (Russia), Dogpile, PrivacyWall, Yep, Mwmbl, Wiby, search.my.site, Naver (South Korea), Seznam (Czechia), Baidu, Sogou and 360 Search (China), Tiger (`tiger.ch`), Swisscows (`api.swisscows.com`) and Google; Wikipedia and other Wikimedia sites, OpenStreetMap, Open Library and the Internet Archive as a floor; for news, Bing News, Google News, DuckDuckGo News, Brave News, Yahoo News, Qwant News, Reuters, Tagesschau, Wikinews; for programming, Stack Exchange, Hacker News, GitHub, GitLab, Codeberg, SourceHut, the npm, crates.io, Docker Hub, Go, RubyGems, Packagist, Hex and MetaCPAN registries, MDN, the Arch and Gentoo wikis, Hugging Face and `discuss.python.org`; for research, arXiv, PubMed, Europe PMC, Crossref, OpenAlex, DOAJ, Semantic Scholar; for opinions, Reddit, Lemmy, Tootfinder, YouTube, SepiaSearch | The query text (at most 400 characters, never a credential), and the backend's IP address | **Settings › Admin › Capabilities › Web search**, or use your own SearXNG, Brave Search API or Tavily |
| **Cards** in a reply, while web search is on | Photos: the words searched for go to `www.bing.com`, then `en.wikipedia.org`, `commons.wikimedia.org` and `api.openverse.org`, or only to the search provider you set up; the photos are downloaded from where they are and kept with the chat. Places: names and addresses go to `nominatim.openstreetmap.org`, and the map's squares come from `tile.openstreetmap.org`. Weather, also for a trip: the place's position goes to `api.met.no` (MET Norway). Products without a photo so far: the name goes to web search (above), and up to four of the pages found are read. Videos: the video's page and picture are read from `www.youtube.com` and `i.ytimg.com`; nothing plays inside Atelier | When a reply shows one of these cards; the map's squares again when you look at it | Turn off web search (above): quizzes, timers, recipes, listening, and your own pictures and sounds still work |
| **Notifications with Atelier closed**, once you turn them on in a browser | Your browser maker's push service (for example `fcm.googleapis.com`, `updates.push.services.mozilla.com` or `web.push.apple.com`) | The notification's title and text, encrypted so that only your browser can read them, and the server's IP address | Leave **Settings › General › Notify this device when Atelier is closed** off |
| **Notifications on an iPhone or iPad**, once you turn them on in the app | Atelier's relay at `push.atelierhq.dev`, which hands them to Apple and stores nothing | The phone's push address, the number on the app's icon, an id of the chat, which kind of news it is (a permission, a question, finished, a reminder), and the title and text, encrypted so that only your phone can read them. For progress on the lock screen: whether it works, waits or is done, how many steps, a fixed word such as `run`, and what it is doing in words, encrypted the same way. The server's IP address | Leave notifications off in the app, or set `ATELIER_PUSH_RELAY` to nothing on the server |
| Web search with your own provider | Your SearXNG address, `api.search.brave.com`, or `api.tavily.com` | The query text, and the API key for Brave and Tavily | The same switch |
| **Reading pages** | The first three result pages of a search, and any URL the model fetches | A GET request. The model's fetches carry `User-Agent: Atelier WebFetch`; the readings of result pages carry a browser-like user agent. What comes back goes to the model. | Fetching: **Settings › Admin › Capabilities › Web fetch**. Reading result pages goes with Web search. |
| **Connectors** | The address of each HTTP or SSE connector you added; stdio connectors are programs on the backend that may contact anything themselves | The tool arguments the model chose, plus the tokens or headers you configured | Disable or remove the connector, switch it off for a chat, or set its tools to **Block** |
| **Desktop update check** | `updates.atelierhq.dev` (a Cloudflare Worker over an R2 bucket), or the server's `/updates` when you use one | A GET for `<stable or beta>/latest.yml` (`latest-mac.yml`, `latest-linux.yml`, or `latest-linux-arm64.yml` on ARM) with `User-Agent: electron-builder`, and on the public feed a `noCache` query parameter holding the current time; your IP. When an update exists, also its `.sig` file and the package. | Yes: **Settings › System › Check for updates automatically**, or `ATELIER_UPDATE_FEED=off` to remove the public feed (a copy connected to a server still asks that server). |
| **Server update check** | `updates.atelierhq.dev/<stable or beta>/latest.yml`, or `api.github.com` with `ATELIER_UPDATES_REPO`. For an update, the container registry of the server's images (`ghcr.io`). | A GET with the server's IP address: every minute while **Update automatically** is on (the default), and when an admin opens **Settings › Admin › Server** (at most every 10 minutes) or presses **Check now** (every time). A server with the updater service then downloads the new images. | **Settings › Admin › Server › Update automatically** stops the checks the server makes by itself. `ATELIER_UPDATE_FEED=off` on the server, with `ATELIER_UPDATES_REPO` unset, stops every check. |
| Desktop updates from your server | `api.github.com` (releases of `ATELIER_UPDATES_REPO`) and the release download | Your `ATELIER_UPDATES_TOKEN` to GitHub's API | Leave the two variables unset |
| **GitHub** (Codespaces, Cloud) | `github.com`, `api.github.com`, and the GitHub tunnel used by `gh codespace ssh` | Your GitHub token; the commands and files of a codespace you work in | Do not connect GitHub in **Settings › Cloud** |
| Skill and plugin installs | `api.github.com`, `codeload.github.com` | An unauthenticated request for the repository you named | Do not install from GitHub |
| **Provider sign-ins** | ChatGPT Plan: `auth.openai.com`, `chatgpt.com`. Claude Plan: Anthropic's sign-in page, opened by Claude Code's own sign-in. GitHub Copilot: `github.com`, `api.github.com`. OpenRouter: `openrouter.ai`. Connectors with OAuth: the connector's own sign-in server | The sign-in exchange; for ChatGPT Plan also a usage request for the limits display | Do not sign in |
| Mistral Vibe allowance | The provider's base URL (`api.mistral.ai`): `/v1/billing/budget` and `/v1/billing/subscription` | Your Vibe key, to read how much of the plan's allowance is used, its plan name and whether pay-as-you-go is on. While an admin has a conversation on a Mistral Vibe model open or opens the context ring's popover, and when the Usage tool runs; a reading is kept for 30 seconds. | Do not add Mistral Vibe |
| ChatGPT Plan model list | `registry.npmjs.org`, besides `chatgpt.com` | A GET of the `@openai/codex` package's latest metadata, to learn the current Codex version the model list is asked with, at most every 6 hours. Nothing about you. | Do not use ChatGPT Plan |
| **Claude Plan** | `registry.npmjs.org` for the Claude Code program (when the provider is added, and again when it is updated), and Anthropic's servers, which Claude Code contacts itself | Atelier runs Anthropic's unmodified Claude Code on the backend and hands it the system prompt, the conversation, tool results and attachments. Claude Code sends them to Anthropic under your own Claude sign-in. Atelier turns off Claude Code's self-update and its own tools. Whatever else Claude Code sends or stores is Claude Code's own behaviour, and Atelier does not change it. | Do not add Claude Plan |
| Code Browser pane | The pages you open in it, and their icons | Ordinary page requests | Do not open pages in it |
| **Atelier for Chrome** and **Atelier for Firefox** | The pages the assistant opens in its own tabs of your browser, and a tab you share from its side panel | Ordinary page loads from your browser, with its cookies for those sites. What the extension reads there goes to the desktop app on this computer, or to the Atelier server you signed the browser in to, then to your model as a tool result | Remove the extension, or don't add it ([Chrome](#atelier-for-chrome), [Firefox](#atelier-for-firefox)) |
| Finding servers on your network | The private /24 networks of this computer, port 7340 (first-run screen only) | `GET /api/health` | It runs only on the **Connect to a server** form |
| Your Atelier server | The server you connected the desktop app or the terminal app to | Everything you do in the app | Choose **Run on this computer** (in the terminal: **Only this computer**) |
| **Terminal app update check** | `updates.atelierhq.dev/<stable or beta>/atelier-cli.json`, at most every six hours, only for a copy the installer put there; `atelier update` also asks the server's `/updates` when connected | A GET; your IP. An update then fetches its `.sig` and the package. | `ATELIER_NO_UPDATE_CHECK=1` |
| SSH hosts and codespaces | The host you connect to | The runner program (uploaded once), the commands, and the file contents the agent reads there | Do not connect |
| Commands the agent runs | Whatever they contact (`git push`, `npm install`, `curl`) | Whatever the command sends | Your permission mode and rules |
| Git actions in the Code panel | Your Git remote for **Push**; GitHub, through `gh`, for **Open pull request** | What `git push` and `gh pr create` send, with the credentials those programs already have | Do not use those buttons |
| **Issue reports and feature requests** | `reports.atelierhq.dev` (a Cloudflare Worker), or `ATELIER_REPORTS_URL` | Only when you press **Send**: the title and description, what you chose to attach (diagnostics, one conversation, pictures), Atelier's version and mode, and an optional contact. Keys, passwords and personal details are taken out first. See [Reporting issues](/reporting-issues/). | Don't send one. An admin can turn them off in **Settings › Help & feedback**. |
| **Co-op between computers** | `coop.atelierhq.dev` (a Cloudflare Worker), or the relay set in `ATELIER_COOP_RELAY` | Only while a session has co-op on: everything the session shows its people (messages, replies, tool calls and results, the changes in the host's folder, attachments), end-to-end encrypted, so the relay can't read it. The relay sees the IP addresses, the room's id, when people connect and how many bytes pass. A guest who answers with their own model gets the session's requests on their computer, where their provider gets them. See [Co-op](/co-op/#privacy). | Don't start or join co-op. `ATELIER_COOP_RELAY=` (empty) switches it off. On a team server, co-op among its own accounts needs no relay; invite links and joining sessions elsewhere use it. |
| **Shared providers** | `coop.atelierhq.dev`, or the relay set in `ATELIER_COOP_RELAY`, and through it the other person's Atelier | If you use a provider someone shared with you: every request to its models (the system prompt, the conversation, tool results, attachments, your memory and instructions), end-to-end encrypted to the sharer's Atelier. The relay can't read it. The sharer's Atelier decrypts it and sends it to the provider with the sharer's key, so the sharer's computer handles your requests in plain form. If you share a provider: your Atelier keeps a connection to the relay for as long as a share exists, also with no chat running, and the other person's requests run with your key. | Don't redeem or create a share. The sharer ends one under **Shared with others**. `ATELIER_COOP_RELAY=` (empty) switches sharing off. |
| **iPhone and iPad app** | Your Atelier server. `huggingface.co` when you download an on-device model in **Settings › On-device models** | To your server, what the web app sends it. To Hugging Face, the requests for the model's files; nothing of your conversations | Don't download an on-device model |
| Fonts, scripts, images, analytics, automatic crash reports | none | none | |

## Model providers

The provider receives the whole request each turn, so it receives whatever is in the conversation: your words, text of files
the agent read, output of commands it ran, images and files you attached, and your standing instructions and memory.
That includes everything in a long conversation, again on each turn (providers may cache it).

- A **local** provider (Ollama, llama.cpp, Basalt, Radiance, LM Studio) on this computer or your network sends nothing further.
- **Anthropic** and **OpenAI** receive your API key in a header.
- **Mistral** and **Mistral Vibe** receive your key in a header, and requests go only to the base URL (`api.mistral.ai`
  unless you changed it). Atelier adds no identifying headers; the body's `prompt_cache_key` is the conversation's id in
  Atelier, so Mistral's cache can keep one conversation's requests together.
- **OpenRouter** requests carry `HTTP-Referer: https://atelierhq.dev` and `X-Title: Atelier` (also sent as `X-OpenRouter-Title`),
  naming the app.
- **ChatGPT Plan** requests carry `originator: atelier`, `User-Agent: Atelier`, your ChatGPT account id, a session id and a
  random installation id that Atelier created when you signed in.
- **GitHub Copilot** requests present themselves as the Copilot Chat extension of VS Code (`editor-version`,
  `user-agent: GitHubCopilotChat/…`), because its API refuses clients it does not know.
- Which model is used where: the chat's model answers; the **Small model** (**Settings › Admin › Models**; unset means the
  chat's own) writes titles and compaction summaries, runs memory updates, suggests next messages and answers questions
  about fetched pages; Auto mode's reviewer and the end-of-turn check are the session's own model. A decision model, when
  one is set up, gets what the table lists for it.

## Dictation

The microphone records only while you [dictate](/dictation/): from the press until you stop.

- **On a Mac** with its own speech recognition, the sound never leaves the Mac.
- **Otherwise** it goes from your window to your Atelier backend, which turns it into text with Atelier's own speech
  model. The backend sends it on to a provider instead (Mistral, OpenAI, Groq, Together, ElevenLabs, Deepgram, or a
  server of your own), with that provider's key, in three cases: an admin chose one; the own model can't run on that
  backend; or you dictate in a language the own model doesn't know and no admin chose a service. In the last two cases
  the first speech service among the providers already set up is used. An admin fixes the choice in **Settings ›
  General › Dictation**.
- **The speech model** is downloaded once, the first time someone dictates on that backend: the model from Hugging
  Face (`huggingface.co`) and its engine from npm (`registry.npmjs.org`). Those requests carry nothing of yours.

Atelier stores neither the sound nor a transcript; what you send is a message like any other.

## Web search and fetch

- Built-in search sends the query to the web engines (DuckDuckGo, Brave, Bing, and the others above when those don't answer) "as a browser would": on the desktop through
  Chromium's network stack, on a server from the server's own address. The news feeds get plain requests with a browser's
  user agent; Wikipedia, Stack Exchange, Hacker News and GitHub get plain requests that name themselves `Atelier
  (self-hosted assistant)`. The engines see the backend's address and the query, not your name or account.
- Your own SearXNG keeps queries off third parties; Brave Search API and Tavily receive the query and your key.
- Queries are refused if they look like a credential or contain one of your stored secrets. Search results are cached in memory
  for ten minutes (two when the model asks for a freshness window).
- Fetching refuses this machine, link-local and (unless an admin allows them) private network addresses. See
  [Security](/security/#web-fetch-and-private-networks).
- With a prompt, the fetched page is given to the small model, which answers from it. The page therefore reaches that
  model's provider.

## Update checks

**The desktop app** asks for `latest.yml` (`latest-mac.yml` on macOS, `latest-linux.yml` on Linux, `latest-linux-arm64.yml` on Linux on ARM) in the `stable` or `beta`
folder of the feed. It does so when its backend starts, after you sign in to a server, and every 5 minutes.

- The request carries your IP address, the path (which names the channel and the operating system) and electron-updater's
  headers, including `User-Agent: electron-builder`. On the public feed it also carries a `noCache` query parameter that
  holds the current time (the server's feed gets none, because it is asked with your sign-in token). Atelier adds no
  account, device id or install id, and the request does not carry the app's version. The public feed counts update
  checks and downloads: per day, which file, version and platform, and the country Cloudflare guesses from the address.
  It stores no IP address, id or user agent with those counts.
- When a newer version exists, the app fetches the package's `.sig` file and the package. The `.sig` request, and on macOS the
  package, go through the app's own network stack, whose user agent typically names Atelier, its version and Electron's.
- **Where it asks.** Connected to a server, first the server's own `/updates` feed (with your sign-in token, sent to that
  server only); if the server offers none (it answers 404), the public feed. On **Run on this computer**, the public feed.
- **Turning it off.** **Settings › System › Check for updates automatically** is on by default. Off, the app asks no feed
  anything by itself; **Check now** still looks. The environment variable `ATELIER_UPDATE_FEED=off` only removes the public
  feed (a copy connected to a server still asks that server), so the switch is the way to stop automatic checks. See
  [Updates](/updates/#turning-the-check-off).

**The server** asks the feed for the newest version by itself, every minute, starting about ten seconds after it starts,
while **Settings › Admin › Server › Update automatically** is on, which is the default. The request is a GET for
`latest.yml` in the `stable` or `beta` folder and carries the server's IP address. When a newer version exists and the
server has the updater service, it downloads the new images from the container registry (`ghcr.io`) and installs them
once nothing is running. With the switch off, the server looks only when an admin opens **Settings › Admin › Server** (at
most every 10 minutes, a failed lookup after one minute) or presses **Check now** (every time). See
[Updates](/updates/).

## GitHub

- A GitHub token you save in **Settings › Cloud** (a personal access token or a device-flow sign-in) is stored encrypted and
  used only for Codespaces: listing them, starting them, and `gh codespace ssh`.
- Skill and plugin installs read public repositories with no sign-in.
- The commands an agent runs in a codespace, and the files it reads there, go to your model provider like any other tool
  result.
- A GitHub Copilot provider signs in with GitHub's device flow and exchanges the token for Copilot access; the token is
  stored encrypted.

## Atelier for Chrome

[Atelier for Chrome](/computer-use/#web-pages-atelier-for-chrome) is a browser extension that lets the assistant work in web pages.
It works in tabs it opened itself (an orange tab group named after the chat) and, from its side panel, in the one tab of
yours you share with a chat by writing there; it never closes that tab. Its own tabs stay open after the reply and close
when you delete or archive the chat.

- **What it reads:** the text, links, buttons and fields of a page in those tabs, and a screenshot of it, when the
  assistant asks. It doesn't read your other tabs, your history or your bookmarks. The side panel shows the title
  and icon of the tab in front, and sends nothing until you write a message.
- **Where that goes:** to the Atelier desktop app on the same computer, through Chrome's native messaging (a local
  program the app registers; no network port), like the messages you write in the side panel. The app adds it to the
  conversation, so it reaches your model provider like
  any tool result. When you dictate in the side panel, the microphone's sound goes the same way to the app, which turns
  it into words (on this computer, or with the provider you chose for dictation), only while you dictate.
- **Signed in to a server:** only if you [sign the browser in](/computer-use/#signed-in-to-a-server-by-itself) to an
  Atelier server, the same goes to that server directly, over a WebSocket to the address you entered (`/api/devices/link`
  for its sessions' calls, `/api/ws` for the side panel's chats), with the sign-in the server gave it. The side panel's
  pictures come from that server's `/api/blobs` with the same sign-in. Sessions of yours on that server can then use
  this browser from your other devices, unless you turn that off in the extension's settings.
- **What it sends itself:** nothing else. Apart from a file you ask it to download, the extension makes no other network requests, carries no analytics and loads
  no code from anywhere. An artifact or visual in a side panel chat is shown in a sandboxed frame from the Atelier app on
  this computer (`127.0.0.1`), as in the app's own window, or from the server's own address when the panel chats there.
- **What it stores:** the numbers of its own tabs and which chat a shared tab belongs to, in the browser's session storage, which the browser clears when it
  closes. In the extension's local storage, from its first start until you remove the extension: a random id for this
  installation, which it gives the desktop app and a server you sign it in to (so a server can tell it is the same
  browser the desktop app relays), the name and server the desktop app on this computer told it (to suggest a name and
  address), and your choice whether its chats are on. Signed in to a server, also the server's address, this browser's
  name and its sign-in token, until you sign out.
- **Files:** when you ask for an upload, the file you named (from the chat or its folder) goes to that website and nowhere
  else. A file from the folder is asked about first. A file it downloads is fetched with your sign-in on that site and
  kept with the chat, in its folder.
- **Your sign-ins:** pages in its tabs load with your browser's cookies, so the assistant can see what you see there when
  you're signed in. It never types passwords or completes a purchase, and it asks before it accepts terms or sends
  anything.

## Atelier for Firefox

[Atelier for Firefox](/computer-use/#atelier-for-firefox) is the same extension for Firefox: it lets the assistant work
in web pages, in tabs it opened itself (an orange tab group named after the chat) and, from its sidebar, in the one tab
of yours you share with a chat by writing there. Its own tabs stay open after the reply and close when you delete or
archive the chat.

- **What it reads:** the text, links, buttons and fields of a page in those tabs, and a picture of it, when the assistant
  asks. It doesn't read your other tabs, your history or your bookmarks. The side panel shows the title
  and icon of the tab in front, and sends nothing until you write a message.
- **Where that goes:** to the Atelier desktop app on the same computer, through Firefox's native messaging (a local
  program the app registers; no network port). The app adds it to the conversation, so it reaches the model provider you
  chose like any tool result. This is why Firefox asks you, when you add it, to allow it to send website content, and the
  personal details, payment information and messages such pages can show: the extension can't work without it. When you
  dictate in the sidebar, the microphone's sound goes the same way to the app, which turns it into words, only while you
  dictate.
- **Signed in to a server:** only if you [sign the browser in](/computer-use/#signed-in-to-a-server-by-itself) to an
  Atelier server, the same goes to that server directly, over a WebSocket to the address you entered, with the sign-in
  the server gave it. The sidebar's pictures come from that server's `/api/blobs` with the same sign-in. Sessions of
  yours on that server can then use this browser from your other devices, unless you turn that off in the add-on's
  settings.
- **What it sends itself:** nothing else. Apart from a file you ask it to download, the extension makes no other network requests, carries no analytics and
  loads no code from anywhere; its source is public. An artifact or visual in a sidebar chat is shown in a sandboxed
  frame from the Atelier app on this computer (`127.0.0.1`), as in the app's own window, or from the server's own
  address when the sidebar chats there.
- **What it stores:** the numbers of its own tabs, its chats' tab groups and which chat a shared tab belongs to, in the
  browser's session storage, which the
  browser clears when it closes. In the add-on's local storage, from its first start until you remove the add-on: a
  random id for this installation, which it gives the desktop app and a server you sign it in to. Signed in to a server,
  also the server's address, this browser's name and its sign-in token, until you sign out.
- **Files:** when you ask for an upload, the file you named (from the chat or its folder) goes to that website and nowhere
  else. A file from the folder is asked about first. A file it downloads is fetched with your sign-in on that site and
  kept with the chat, in its folder.
- **Your sign-ins:** pages in its tabs load with your browser's cookies, so the assistant can see what you see there when
  you're signed in. It never types passwords or completes a purchase, and it asks before it accepts terms or sends
  anything.

## Telemetry and crash reports

None. Atelier sends no usage analytics, tracking, crash reports or error reports to anyone. What was checked: the source and
the dependency lists of the desktop app, server, core, interface and protocol packages for analytics and error-reporting
libraries (Sentry, PostHog, Mixpanel, Amplitude, Segment, Google Analytics, Plausible, Datadog, Bugsnag, Rollbar, LogRocket,
FullStory, Hotjar, Statsig, LaunchDarkly, Umami, Matomo) and for a crash reporter, and found none. The interface loads no fonts,
scripts or images from other hosts (its Content-Security-Policy would not allow it), and the built pages contain no external
address. The runner program, which runs your commands, contains no network code of its own. The documentation site and the
product website are separate from the app.

**Copy diagnostics** (**Settings › System**, and the screen shown when a page breaks) sends nothing. It builds a plain-text
summary on your computer, puts it on your clipboard, and stops there; whether it goes anywhere is up to you when you paste
it. The summary has the version, system, how many providers and connectors are set up and their types, the last error and
the end of the app's log, with keys, tokens, addresses, file paths outside Atelier's own folders, email addresses, account and
computer names and message text taken out. See [Troubleshooting](/troubleshooting/#reporting-a-bug).

With no chat running, the only things Atelier contacts by itself are the desktop update check above, a server's own
update check (every minute while **Update automatically** is on), the health and model-list requests to the providers
you added (for ChatGPT Plan, also the version lookup and the usage request in the table; for Mistral Vibe, the allowance
reading while an admin has a conversation on it open), and the co-op relay for as long as you share a provider with
another Atelier. Opening the **Connect to a server** form scans your local network once.

## The request log

**Settings › Admin › Developer › Record provider requests** is **off by default**. While on, the backend keeps the last 100
requests it sent to providers, **in memory only**: method, address (credential-looking query parameters replaced),
request headers (any header named like auth, token, key, secret, cookie or password replaced), the request size in bytes,
the status and the time taken, and for a failed request up to 4,096 characters of the error response. Prompts and replies
are never recorded. Only admins see it. It is cleared by **Clear** and when the backend restarts. Nothing is written to disk
or sent anywhere. Connector logs in the same page show what a connector printed, with credentials masked.

## Where your data is stored

Conversations, files, memory and settings are stored on the backend: in `~/.atelier/data` on your computer, or in the
server's volume. Provider keys and tokens are encrypted; conversations are not. The full map of folders and files is in
[Data and files](/data-and-files/).

- **Settings › Privacy › History › Keep conversations**: **Keep everything** (default), or delete conversations untouched for
  30, 90 or 365 days (pinned ones stay). The sweep runs every 24 hours while the backend is running, the first one 24 hours
  after it started, so an app that is quit within a day of starting never runs it.
- **Settings › Privacy › Your data**: **Export** (a zip of your conversations, projects, artifacts, files and memory) and
  **Delete all…** (every conversation, after typing `DELETE`).
- **Memory** (**Settings › Memory**): **Generate memory from chats** and **Search and reference chats** are on by default;
  **Include sensitive topics in memory** is off. Memory is stored per account; building it sends chat content to the small
  model's provider. See [Memory](/memory/).

### Temporary chats

A temporary chat (the ghost button on the new-chat page, File › New Temporary Chat, ⇧⌘N / Ctrl+Shift+N) never appears in the
sidebar, lists, search or the Artifacts page, and is deleted with its files and artifacts when you leave it or close its
window; a sweep removes any left behind after a day, and the rest when the backend starts again, unless a window reopens
them. Nothing of it is saved to memory. It is still **sent to the model
provider** like any chat. **Settings › Privacy › History › Temporary chats** chooses between **Don't save (default)** and
**Start fresh**, which also keeps memory, personal instructions, your name and project context away from the model (admin
instructions and safeguards still apply). Temporary chats exist in Chat only, and are not in an export.

## Who can see what

| Who | What they can see |
|---|---|
| The model provider | Everything sent to it (first table). |
| Search engines and pages | Queries, and the backend's IP address and user agent. |
| The update feed's operator | The IP address, time and path of update requests. The feed keeps counts of update checks and downloads per day, file, version, platform and country, with no address, id or user agent. |
| A server's admins, in the app | The account list, usage added up across accounts on **Settings › Usage › Everyone**, each person's use (tokens, cost and requests) against the limits that apply to them on **Settings › Admin › Limits**, connector logs, and the [activity log](/accounts/#the-activity-log) of who changed what and who signed in from which address. Not conversations, memory or files. See [Accounts](/accounts/#what-admins-can-and-cannot-see). |
| Whoever runs the server's host | The whole data folder: conversations and files in plain form, secrets decryptable with the key in the same volume unless you set `ATELIER_SECRET_KEY` elsewhere. |
| Your other signed-in devices | Your conversations, unless you turn off [Remote control](/remote-control/). |
| Other people with accounts | Nothing of yours, unless you invite them to a co-op session. |
| Someone whose provider you use (a shared provider) | Every request you send to that provider's models: their Atelier decrypts it to pass it to the provider. Atelier shows them only how much each share used. |
| People in a co-op session with you | Everything in that session: messages, replies, tool calls and results, the changes in the session's folder, attachments, and the people's names and pictures. Nothing else of yours: no other sessions, memory, settings, terminal or files beyond the session's changes. See [Co-op](/co-op/). |
| The co-op relay's operator | IP addresses, room ids, connection times and byte counts. Not the content: it is end-to-end encrypted. |
