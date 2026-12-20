---
title: Data and files
description: Every folder and file Atelier reads or writes on a computer or a server, how settings files are laid out, and how to move, back up, export and delete your data.
---

Atelier keeps its state in the places listed on this page. Outside them it writes only what you ask for (an export you
save, the update disk image a Mac offers to download), the launch-at-login entry, the desktop app's own log on macOS
(`~/Library/Logs/Atelier`), a small file in each installed browser's `NativeMessagingHosts` folder that tells the browser
where Atelier's extension helper is (on Windows a registry entry under your user instead), its own shortcuts on Windows,
and the files the agent itself creates in the folders you open.

## Where things live

| What | Desktop app, **Run on this computer** | Server (Docker image) |
|---|---|---|
| Config folder (settings, skills, prompts overrides) | `~/.atelier` | `/data` (same as the data folder) |
| Data folder (database, attachments, scratch folders) | `~/.atelier/data` | `/data` |
| The app's own profile (sign-in, window and browser caches) | Electron's user data folder, see [below](#the-desktop-apps-profile) | none |
| Secrets key | your OS's secure storage (Keychain, Credential Manager, Secret Service) | `/data/secret.key`, or `ATELIER_SECRET_KEY` |
| Per-project files | `.atelier/` and instruction files inside each folder you open | the same, inside the folder or codespace where it lives |

On Windows `~` is your user profile (`C:\Users\you`), so the data folder is `C:\Users\you\.atelier\data`.

**Settings › System › Data folder** (desktop app only) shows the path and has a **Show in Finder** button (**Show in
Explorer** on Windows, **Show in folder** on Linux). In the desktop app connected to a server, that row shows the
app's own profile folder instead, because the server holds the data.

When you run the server from source without `ATELIER_DATA_DIR`, it uses a folder named `.atelier-data` in the directory
you started it from. The image sets `ATELIER_DATA_DIR=/data` and runs as an unprivileged user (`atelier`).

## The config folder

The config folder holds what you could write by hand. Atelier watches it, so edits take effect without a restart.

| Entry | What it is |
|---|---|
| `settings.json` | System settings, written by admins in Settings. See [Settings files](#settings-files). |
| `AGENTS.md` | The **System AGENTS.md** (**Settings › Admin › Code**): instructions every Code session and every chat in a folder follows, for every account. |
| `ATELIER.md` | On the desktop, your own personal instruction file for Code and for chats in a folder. On a server, a system-level file read like `AGENTS.md`. |
| `skills/`, `commands/`, `agents/` | Skills, slash commands and sub-agent definitions that belong to Atelier. See [Customize](/customize/). On the desktop, skills you install go to `~/.agents/skills` instead (see below). |
| `skills-lock.json` | Which GitHub skills were installed from where (Settings › Skills › Install from GitHub). |
| `plugins/cache/`, `plugins/installed.json` | Plugins Atelier installed, and the list of them. See [Hooks and plugins](/hooks-and-plugins/). |
| `prompts/` | Your overrides of Atelier's built-in prompts: a file named like the template (`chat.full.md`, `notes/date.md`) replaces it. Empty files are ignored. See [Prompts](/prompts/). |
| `skills-cache/` | Created by the runner in every home folder where it runs (this computer, SSH hosts, codespaces) for downloaded skill files. The only part of `~/.atelier` a session's file tools can reach by default. |
| `data/` | The data folder (desktop only; on a server it is the config folder itself). |

On the desktop, Atelier also reads and writes folders it shares with other agents:

| Path | What |
|---|---|
| `~/.agents/skills/` | Where skills you install from Settings are put (the layout `npx skills -g` uses). |
| `~/.claude/skills/`, `~/.claude/commands/`, `~/.claude/agents/` | Read when Claude Code compatibility is on (**Settings › Admin › Code › Claude Code compatibility**, on by default). With compatibility on, installing a skill also links it from `~/.claude/skills`. |
| `~/.claude/CLAUDE.md`, `~/.claude/settings.json`, `~/.claude/plugins/` | Read with compatibility on: your personal instructions, permission rules and hooks, and the plugins Claude Code installed. Atelier never writes to them. |

## The data folder

| Entry | What it is |
|---|---|
| `atelier.db` | The SQLite database: accounts, sign-in sessions (as hashes), conversations and every message, projects, artifact versions, memory, per-person preferences, usage records, workspaces and devices, passkeys, identity providers, per-person limits, the rows of generated images, the admin activity log (sign-ins with the address they came from) and the encrypted secrets. While Atelier runs you will also see `atelier.db-wal` and `atelier.db-shm`: they belong to the database and are part of any copy. |
| `blobs/` | Attachments, images, generated files and other large content, each stored once under its SHA-256 name (`blobs/ab/cd/abcd…`). The database says what refers to what. |
| `secret.key` | Server only: the 32-byte key that encrypts stored secrets, base64, mode 0600. Absent when `ATELIER_SECRET_KEY` is set. |
| `screen-lock.json` | Desktop, **Run on this computer** only: the optional screen lock (a scrypt hash, auto-lock minutes, failed-attempt count). Deleting it removes the lock. See [Security](/security/#screen-lock-on-this-computer). |
| `scratch-workspaces/<account id>/scratch-<date>-<hex>/` | The empty folders (`<account id>` is an internal id, not a username) Code sessions get when you choose **No folder**, and the ones former Cowork tasks were given. A Code session's is deleted with the session; a former Cowork task's stays. |
| `chat-sandboxes/<account id>/chat-<date>-<hex>/` | Desktop only: the folder of a chat's sandbox, where a chat without a folder runs its file and command tools. On a server the sandbox is in its own container instead. |
| `ssh/` | Desktop only: a small askpass helper Atelier writes to answer `ssh` prompts for saved connections, and short-lived `askpass-*.log` files that record the questions `ssh` asked (never your answers). |
| `sandbox/id_ed25519` | Server only: the key the server uses to log in to the sandbox container. Its public half is published to the `sandbox-keys` volume. |
| `sandbox/slots.json` | Server only: which account has which Unix user in the sandbox container (`sbx000`, `sbx001`, …). Back it up with the rest: the users own the accounts' chat folders in `sandbox-home`. The sandbox refuses a user the server gives to another account than before, so a lost file does not hand one account another's folders. |
| `home/` | Server image only: `HOME` is `/data/home`, so whatever the GitHub CLI, Git or SSH keep in the home folder survives container recreation. |
| `claude-code/` | Only with a Claude Plan provider. `bin/` holds the Claude Code program as downloaded from npm. `people/<account id>/` is each person's Claude Code configuration folder: Claude Code keeps the person's Claude sign-in there, and its own records of the conversations it ran. Atelier does not encrypt this folder, and nothing in Atelier deletes from it when a conversation is deleted (see [Deleting data](#deleting-data)). |
| `speech/` | Atelier's own speech model and its engine for dictation, downloaded the first time they are needed. |
| `decisions.json` | Only with a decision model: how Auto mode's quick check compared with the reviewer (counts and timings), and for the last 10 cases where they disagreed the tool, the start of its input (up to 300 characters) and the reviewer's verdict, in plain text. |
| `coop-tracks/` | The git worktrees of parallel tracks started in a co-op Code session whose folder is on the backend's own computer. |
| `auto-update.json` | Server only: which version the last automatic update was for, so a server that stays on the old version does not install again every minute. |

The backend writes no log file: a server prints its log to the container's output. The desktop app keeps a small log of
its own main process (`main.log`, at most about 1 MB, with the older half in `main.old.log`): how a start went and what
failed or crashed, no conversations. It is in `~/Library/Logs/Atelier` on macOS and in `logs/` in the
[profile folder](#the-desktop-apps-profile) on Windows and Linux. The terminal app keeps its own (below). See
[Troubleshooting](/troubleshooting/#reading-logs).

Generated images, videos and sounds are blobs like attachments, with a row in `generated_images` (a `kind` column says which) for the **Images** page. A video can be up to 512 MB, a sound 256 MB. They go with their
conversation, and they're included when you export your data.

### What is encrypted and what is not

- **Encrypted:** provider API keys, connector tokens, sign-ins for ChatGPT Plan and GitHub Copilot, saved SSH
  passwords, and OAuth tokens. On a server they use AES-256-GCM with `secret.key`; in the desktop app they are encrypted
  with Electron's `safeStorage`, which keeps its key in your OS account's secure storage.
- **Not encrypted:** conversations, memory, files and settings. Anyone who can read the data folder can read them. The
  screen lock hides the app; it does not encrypt anything. Use your disk's encryption (FileVault, BitLocker, LUKS) for
  that.
- **Not Atelier's to encrypt:** a Claude Plan sign-in. Claude Code makes it and keeps it itself, in `claude-code/people/`
  in the data folder. Atelier never reads it and does not put it in its encrypted secrets.

Because the desktop's encryption key belongs to your OS account, **a copy of the data folder on another computer or
under another OS account cannot decrypt the stored keys**. Chats and files come across; you add the provider keys again.

## The desktop app's profile

The desktop app keeps a few small files of its own in Electron's user data folder:

| OS | Folder |
|---|---|
| macOS | `~/Library/Application Support/Atelier` |
| Windows | `%APPDATA%\Atelier` |
| Linux | `~/.config/Atelier` |

| File | What it is |
|---|---|
| `connection.json` | Your choice at first run: `{"mode":"local"}` or `{"mode":"server","serverUrl":"…"}`. Deleting it brings the first-run choice back (**Log out** does the same on a server). **Settings › Connection** changes it. |
| `session.bin` | Your sign-in token for the chosen server, encrypted with the OS's secure storage. It is bound to the server address it was issued for. |
| `device.json` | A random id that names this computer as one of your devices. |
| `trusted-folders.json` | The folders you trusted here, as a JSON list of absolute paths. A server you are signed in to can start work only inside these. |
| `lending.json` | What this computer lets each server you are signed in to do here besides working in your trusted folders, such as running a connector's program or reaching an address on your network. |
| `computer-use.json` | Your computer use settings on this computer: on or off, and what each app may do. |
| `updates.json` | The update channel and whether Atelier checks by itself: `{"channel":"stable","automatic":true}`. `channel` is `stable` or `beta`; `automatic` is **Settings › System › Check for updates automatically**. A missing or unreadable file means stable and automatic. |
| `update-staging/` | macOS only: a downloaded update waiting for you to quit Atelier. |
| `Partitions/atelier-browser` | The Code Browser pane's cookies and storage. |
| `logs/` | Windows and Linux: `main.log` and `main.old.log`, the app's own log (on macOS it is in `~/Library/Logs/Atelier`). |
| `shortcuts-version`, `app-icon.ico` | Windows only: which version last checked the app's shortcuts, and the icon they use. |
| `ssh/` | The askpass helper and its short-lived logs for SSH hosts reached from this computer for a server. |
| the rest | Chromium's own profile (caches, local storage, preferences). |

Uninstalling Atelier removes the app only. Your `~/.atelier` folder and this profile stay.

## The terminal app

[Atelier CLI](/cli/) keeps its things apart from the desktop app's, in `~/.atelier/cli` (`ATELIER_CLI_DIR` moves it):

| Entry | What it is |
|---|---|
| `config.json` | Your choice of connection (this computer or a server) and the app's own small preferences. |
| `credentials.json` | Your sign-in to a server and the key for API keys kept on this computer, only where the system's store (macOS keychain, Secret Service, DPAPI) can't be used. Readable by you only. |
| `device.json` | A random id that names this computer as one of your devices. |
| `trusted-folders.json`, `lending.json` | The folders you trusted in the terminal app, and what it lends a server. |
| `history.jsonl` | What you sent before, per folder, in plain text: the up and down arrows in the message box go through it. **Delete all…** does not clear it; delete the file to clear it. |
| `logs/` | `cli.log` and `daemon.log`: the app's and its background service's own errors. |
| `run/` | The background service's socket and `daemon.token` (see [Security](/security/#the-terminal-app)). |
| `data/` | With **Only this computer**: the terminal app's own database, blobs and scratch folders, laid out like [the data folder](#the-data-folder). Its `settings.json` and `prompts/` are beside it, in `~/.atelier/cli`. |
| `ssh/`, `updates/` | The askpass helper for saved SSH connections, and a downloaded update. |

Your skills, commands, agents and instructions in `~/.atelier` and `~/.claude` are found from the terminal app as on the
desktop.

## Settings files

There are two kinds of settings, stored differently:

- **System settings** (what admins change under **Settings › Admin**) are one JSON file, `settings.json` in the config
  folder. They apply to everyone on that backend.
- **Personal preferences** (theme, default model, memory switches, privacy, your instructions) belong to your account
  and live in the database, not in a file. They follow you to every device you sign in on.

Every setting, with its label and Settings page, is listed in the [Settings reference](/reference/settings/).

### Reading and editing `settings.json`

- Settings writes exactly the key you changed and keeps keys it does not know.
- You can edit the file by hand. Atelier picks the change up as soon as the file is saved.
- A top-level key that does not validate is left out (the rest of the file still applies), and admins see a notice at the top
  of Settings: "The settings file has settings that don’t apply until it is fixed", followed by what is wrong. A file that is not valid JSON is ignored entirely, and Settings refuses to write until you
  fix it, so it never overwrites your edit.
- Strings may refer to secrets and environment variables instead of holding them: `${secret:my-key}` is a stored secret,
  `${NAME}` an environment variable of the backend's process, `${NAME:-fallback}` the same with a default. Settings cannot
  refer to a person's own secrets (their GitHub token, saved SSH passwords).

### The shape of `settings.json`

Every key is optional. This is the complete list with the default used when a key is absent:

| Key | Default | Notes |
|---|---|---|
| `providers` | `[]` | One object per provider: `id`, `type` (`ollama`, `llamacpp`, `anthropic`, `openai`, `openai-compatible`, `chatgpt`, `copilot`, `claude-code`, `shared`, `mistral`, `mistral-vibe`), `name`, `baseUrl`, `apiKey` (usually `${secret:…}`), `headers`, `enabled` (`true`), and optional `parallelRequests` (1 to 64), `vramGiB` and `modelsAtOnce` (1 to 16). |
| `models.defaults` | `{}` | `chat`, `work`, `code`, `small`: model references like `ollama/qwen3`. **Default model for everyone** is stored as `chat`; Code follows it until `code` is set. `work` was Cowork's and is no longer used. `image`, `video`, `speech`, `music` and `sound` are the default models for generated media. |
| `models.aliases` | `{}` | What `opus`, `sonnet`, `haiku` and `fable` stand for. |
| `models.overrides` | `{}` | Per model: `hidden`, `displayName`, `favorite`, `order`, `contextLength`, `maxOutputTokens`, `temperature` (0 to 2), `toolCalling` (`native`, `prompted`, `none`), `vision`, `promptSize` (`light`, `standard`, `max`; the older `promptTier`, `full` or `compact`, is still read), `systemPrompt` (extra instructions for this model, up to 20,000 characters), `manual`. |
| `capabilities.webSearch` | `enabled: true`, `provider: "auto"` | `provider` is `auto`, `searxng`, `brave` or `tavily`; `url` for SearXNG, `apiKey` for Brave and Tavily. |
| `capabilities.webFetch` | `true` | Lets models read pages by URL. |
| `capabilities.webFetchPrivateNetworks` | `false` | File-only: lets WebFetch reach LAN and VPN addresses. Loopback and link-local addresses stay blocked. See [Security](/security/#web-fetch-and-private-networks). |
| `pricing` | `{}` | Dollars per million tokens per model (`input`, `output`, optional cache and long-context prices). |
| `imageProviders` | `[]` | Media providers (images, video, sound), one object each: `id`, `type`, `preset`, `name`, `baseUrl`, `apiKey` (usually `${secret:…}`), `headers`, `enabled` (`true`), `parallelRequests`. See [Image generation](/image-generation/). |
| `imageModels.overrides`, `imagePricing` | `{}` | Per media model: its overrides, and its prices. |
| `imageGeneration` | `enabled: true`, `maxImagesPerTurn: 8` | Also `maxImagesPerUserPerDay`, `maxSpendPerUserPerDayUsd`; for video `videoEnabled` (on), `maxVideosPerTurn` (2), `maxVideosPerUserPerDay`, `maxVideoSpendPerUserPerDayUsd`; for sound `audioEnabled` (on), `maxAudioPerTurn` (6), `maxAudioPerUserPerDay`, `maxAudioSpendPerUserPerDayUsd`. The per-person limits are unset by default. |
| `dictation` | `enabled: true` | `source` names the speech service; unset, the backend chooses (Atelier's own model first). See [Dictation](/dictation/). |
| `decisions` | `enabled: true`, `autoMode: "compare"`, `tool: true`, `helpers: true`, `services: []` | [Decision models](/decision-models/): `source` names the one to ask, `services` are the services added only for them (`id`, `name`, `type`, `baseUrl`, `apiKey`, `models`), `autoMode` is `off`, `compare` or `approve`. |
| `limits` | `{}` | Per-person limits on text models for everyone: `tokensPerDay`, `tokensPer30Days`, `costUsdPerDay`, `costUsdPer30Days`, `requestsPerHour`. None until an admin sets one. |
| `context.autoCompactAt` | `0.85` | How full the context window gets before Atelier summarizes (0.5 to 0.98). |
| `ultracode.enabled` | `true` | Whether the Ultracode effort stop exists. |
| `checkpoints.retentionDays` | `30` | How long Rewind keeps file versions (1 to 3650). |
| `server.signup` | `"invite"` | `invite` or `open`. See [Accounts](/accounts/). |
| `server.autoUpdate` | `true` | **Update automatically**: a server looks for a new version every minute and installs it when nothing is running. See [Updates](/updates/). |
| `server.updateChannel` | `"stable"` | `stable` or `beta`: which versions a server's update looks for. |
| `audit.retentionDays` | `90` | How long the admin activity log keeps its entries (7 to 365). |
| `permissions` | `defaultMode: "auto"`, empty lists | `defaultMode` is `auto`, `default`, `acceptEdits`, `plan`, `planAuto` or `bypassPermissions`; `allow`, `ask`, `deny` take rules in Claude Code syntax; `additionalDirectories` are folders sessions may use besides their own. See [Permissions](/permissions/). |
| `hooks` | `{}` | System hooks in Claude Code's format (`PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `SessionStart`, `Stop`). They run only for folders on the machine the backend itself runs on. |
| `cloud.github.clientId` | unset | Client id of a GitHub OAuth app with device flow, for Codespaces sign-in. |
| `enabledPlugins`, `extraKnownMarketplaces` | `{}` | Plugin switches and the marketplaces plugins came from, in Claude Code's shape. |
| `compat.claudeCode` | `true` | Whether Claude Code's files are read too. See [Claude Code compatibility](/claude-code-compatibility/). |
| `mcpServers` | `{}` | Connectors, in Claude Code's `mcpServers` shape (`type`, `command`, `args`, `env`, `url`, `headers`, `enabled`, `disabledTools`, `auth`, and Atelier's own `preset`). |
| `prompts.organizationInstructions` | `""` | **Instructions for every conversation** (up to 20,000 characters). |
| `safeguards` | `enabled: false`, `categories` (`sexual: true`, `hate: true`, `harassment: false`, `selfHarm: false`), `profile: "adult"`, `crisisResources: ""` | The optional content safeguards. |
| `memory.manualEditing` | `false` | **Let people edit memory by hand.** |
| `developer.inspector` | `false` | **Record provider requests.** |
| `reports.enabled` | `true` | Whether people can send issue reports and feature requests. See [Reporting issues](/reporting-issues/). |

:::note
Only the global `settings.json` is read as system settings. A project's `.atelier/settings.json` contributes permission
rules and hooks only, as described next.
:::

## Files inside your projects

Atelier writes into a project only when you ask it to, with two exceptions it tells you about. What it reads:

| Path in the project | Used for |
|---|---|
| `ATELIER.md`, `AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` | Instructions, from the folder you open and every folder above it. `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/**.md` (in the folder you open) are read only with Claude Code compatibility on. `@path` imports are followed four levels deep, and a file is cut at 60,000 characters. |
| `.atelier/settings.json`, `.atelier/settings.local.json` | **Permission rules** (`permissions.allow`, `ask`, `deny`) and **hooks**, for sessions in this folder. Nothing else in these files is used. |
| `.claude/settings.json`, `.claude/settings.local.json` | The same two things, with compatibility on. |
| `.atelier/skills/`, `.agents/skills/`, `.claude/skills/` | Project skills. |
| `.atelier/commands/`, `.claude/commands/` | Project slash commands. |
| `.atelier/agents/`, `.claude/agents/` | Project sub-agents. |

The two exceptions: choosing **Always allow in this project** on a permission prompt adds the rule to
`.atelier/settings.local.json` (your own layer for this checkout) and lists that file in the repository's
`.git/info/exclude`, never in the project's `.gitignore`; and a Code session without a folder works in a scratch folder
in the data folder.

Hooks in these files run commands as you on the machine that holds the folder. Opening a folder is the trust decision
(**Trust this workspace?**), so open only folders you trust.

## Moving the data folder

Settings shows the data folder but has no control to move it. To move it:

1. Quit Atelier.
2. Move the folder (`~/.atelier/data` on the desktop) to its new place.
3. Tell Atelier where it is, either of these:
   - Create a symbolic link at the old path that points to the new folder. This works for apps started from the Dock or
     Start menu, which do not see your shell's environment.
   - Set `ATELIER_DATA_DIR` to the new path for the process that starts Atelier (a shell, a launcher, or `launchctl
     setenv` / a user environment variable on Windows), then start Atelier. `ATELIER_CONFIG_DIR` moves the config folder
     the same way, and the data folder follows it unless `ATELIER_DATA_DIR` is also set.
4. Start Atelier and check that **Settings › System › Data folder** shows the new place.

On a server, change the volume, not the variable: mount a different volume or a host folder at `/data`.

The folder must be on a local disk. SQLite does not work reliably over network file systems.

## Exporting your data

**Settings › Privacy › Your data › Export** builds a zip of everything that is yours and saves it where you choose:

| In the zip | What |
|---|---|
| `conversations.json` | Every conversation with its full message tree (all branches, tool calls, usage), with title, mode, project, model and timestamps. |
| `conversations/<title>-<id>.md` | The active branch of each conversation as readable Markdown. |
| `artifacts/<title>-<id>-v<n>.<ext>` | Every version of every artifact (`html`, `jsx`, `svg`, `mmd`, `md` or `txt`). |
| `projects.json` | Projects with their descriptions and instructions. |
| `memory.json` | Your memory entries. |
| `files/<id>-<name>` | Files you uploaded or that were generated for you. |
| `attachments/<title>-<id>/<n>-<name>` | Every picture and document your conversations refer to, also those that exist only inside a message (pasted images, screenshots and images a tool returned, images the assistant made). `<n>` is the message's place in the conversation. A file already in `files/` is not stored twice. |
| `attachments.json` | Which message each of those belongs to, and where it is in the zip. A file that is no longer stored, or that no longer fit (an archive holds at most about 60,000 files and 3.5 GB), is listed with the reason instead. |

Temporary chats are never in an export. An export covers your account only and is a copy for you to keep or move, not a
backup of the server: it does not hold settings, accounts, provider keys or other people's data.

## Backing up and restoring

### The desktop app

1. Quit Atelier, so the database is not being written.
2. Copy the whole `~/.atelier` folder (settings, skills, data). Copy the profile folder too if you want to stay signed in
   to a server without signing in again.
3. To restore, quit Atelier, put the folders back, and start it.

Stored provider keys do not survive a restore onto a different computer or OS account (see
[above](#what-is-encrypted-and-what-is-not)).

### A server

Stop the server first so the database and its write-ahead files are consistent, copy the volume, start it again:

```bash
docker compose stop atelier
docker volume ls                       # find the volume, e.g. atelier_atelier-data
docker run --rm -v atelier_atelier-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/atelier-data.tgz -C /data .
docker compose start atelier
```

To restore, create an empty volume, unpack the archive into it, and start the server against it. Two details matter:

- **The key.** Without `ATELIER_SECRET_KEY`, the key is `secret.key` inside the volume, so the archive contains both the
  encrypted secrets and the key to read them. Treat the archive as sensitive, or set `ATELIER_SECRET_KEY` yourself (see
  [Run a server](/self-hosting/#the-secrets-key)) and keep that value in your password manager rather than in the backup.
  Restoring with a different key leaves stored secrets unreadable; you re-enter them.
- **The other volumes.** `caddy-data` holds your TLS certificates (losing it only means they are issued again).
  `sandbox-home` holds the chats' working folders, owned by the accounts' Unix users that `sandbox/slots.json` (in the data volume)
  assigns; keep the two together. `sandbox-keys` and `updater-secret` are recreated by the server.

## Deleting data

| To delete | Do |
|---|---|
| All your conversations | **Settings › Privacy › Your data › Delete all…**, then type `DELETE`. Every chat and Code session goes with its messages, files and artifacts. Projects, memory, settings and your account stay. Folders on disk are untouched. |
| Old conversations automatically | **Settings › Privacy › History › Keep conversations**: 30, 90 or 365 days. Every 24 hours while the backend runs (the first time 24 hours after it started), conversations you have not touched for longer (pinned ones excepted) are deleted, then attachments nothing refers to any more. |
| One conversation | Its title menu › **Delete**. |
| Claude Code's own records | Deleting a conversation, **Delete all…**, a temporary chat's end and the retention sweep remove Atelier's copy only. What Claude Code kept of conversations on a Claude Plan model stays in `claude-code/people/<account id>/` in the data folder. To remove it, quit Atelier (or stop the server) and delete that folder; the person then signs in to Claude Plan again. |
| Temporary chats | They delete themselves when you leave them. A sweep removes any left behind after a day. |
| A person | **Settings › Admin › Users › Delete…** removes their account with their chats, projects, files, memory, devices and passkeys. Usage records stay, no longer tied to a name. |
| Rewind history | Older than **Keep checkpoints for** (**Settings › Admin › Code**, 30 days by default) is pruned in the same 24-hour run. |
| The activity log | Entries older than `audit.retentionDays` (90 days by default) are removed in the same 24-hour run and when the server starts. |
| Everything on a computer | Quit Atelier and delete `~/.atelier` (the terminal app's `~/.atelier/cli` is inside it), the profile folder, the log folder on macOS (`~/Library/Logs/Atelier`), and any scratch folders you made. Also delete the macOS Keychain item or equivalent if you want the encryption key gone. |
| Everything on a server | `docker compose down -v` removes the containers and **all** volumes, including the data. There is no undo. |

A Code session's scratch folder is deleted with the session: move the session into a folder of yours to keep its files.
Chat sandboxes and the folders former Cowork tasks were given stay when their session is deleted; delete them by hand if
you do not want them.

## What the runner leaves behind

The runner is the small program Atelier starts to read, write and run things in a folder. Besides the folder itself it
creates:

- `~/.atelier/skills-cache/` (mode 0700) in the home folder of the machine it runs on.
- On an SSH host or in a codespace: the runner itself at `~/.atelier/runner/<version>/atelier-runner`, uploaded the first
  time and checked against a checksum, plus `~/.atelier/scratch-workspaces/` for sessions without a folder.
- A temporary folder named `atelier-runner-…` in the system's temp folder for as long as it runs.

Its file tools can reach the folder you opened, any additional directories you allowed, and `skills-cache`. They cannot
reach the rest of `~/.atelier`, which on the desktop holds the database. Commands a session runs are different: they run
as you and can read what you can, which is what [permissions](/permissions/) guard.
