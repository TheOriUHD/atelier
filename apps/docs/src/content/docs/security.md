---
title: Security
description: "What Atelier protects and what it does not: the permission model, Auto mode's limits, sandboxes, the web server's defenses, secrets, updates, and how to report a problem."
---

This page says what each part of Atelier does to protect your computer, your accounts and your data, and where that
protection stops.

## The short version

- Code sessions, and chats given a folder, **run commands as you**, on the machine whose folder they work in. They are
  not sandboxed. The protection is the [permission system](/permissions/), and in the default mode that is partly a
  language model's judgment.
- A server **never runs a session's commands on its own machine**. A session runs in a desktop's folder you trusted, in
  a codespace, or, for a chat without a folder, in a separate sandbox container. With a [Claude Plan](#claude-plan)
  provider the server does run one program of its own: Anthropic's Claude Code.
- Secrets (provider keys, tokens) are encrypted at rest and never shown again. Conversations and files are **not**
  encrypted at rest.
- The web server checks every sign-in and live connection against the address people use, keeps sessions in HttpOnly
  cookies, and sends a strict Content-Security-Policy. Put it behind HTTPS.
- Updates of the desktop app and the terminal app are verified against a key built into the app before anything is
  downloaded. A server's images are not checked against that key (see [Updates](#updates)).

## What Code and chats in a folder can do

A Code session, or a chat you gave a folder, can read and write files in its folder and run shell commands there. The commands are
ordinary processes started by the **runner**, a small program (written in Go) that Atelier starts on the machine that has
the folder: your computer, an SSH host, a codespace. The runner:

- speaks to Atelier only over its standard input and output: it opens no network port;
- confines its **file tools** (read, write, search, list) to the folders it was given: the folder you opened, a skills
  cache, and the folders an admin listed under **Settings › Admin › Code › Additional directories**. When a call on a file outside them is allowed, by you or by Auto mode (which lets
  reads outside the folder through), the runner also takes the nearest folder around that file, never the filesystem root,
  your home folder or the folder above it. Paths are made absolute and symlinks are resolved first, so a link inside the
  folder cannot lead out of it. Unless a call you approve reaches it, the rest of `~/.atelier`, including the database, is
  out of reach of file tools;
- starts commands (Bash, terminals, hooks) with **your** privileges. Confinement to a folder applies to the file tools;
  a command can `cd` anywhere, read anything you can read and use the network. That is why running them is a decision
  the permission system makes.

Opening a folder asks **Trust this workspace?** Project files that run code are part of that trust: hooks in
`.atelier/settings.json` or `.claude/settings.json`, and the instruction files the model reads, come from the folder.
A codespace is asked too, and the backend enforces the answer: until you agree, a
folder's hooks, permission rules, instruction files, skills, commands and agents are ignored, whichever client (a browser
included) added it. Codespaces are trusted one at a time.

A desktop app connected to a server lends only the folders you picked in its own folder picker, and the check follows
symlinks. **Trusting a folder for a server lets that server's sessions, and the server itself if it were compromised, run
commands as you on that computer.** Trust folders only for a server you would let do that.

## The permission model

Every tool call is judged in this order, in every mode: **deny rules** (the call is refused), then, in Plan mode,
anything that changes something is refused; **ask rules** (you are asked); **allow rules**; then the mode's default.

Rules are written like Claude Code's (`Bash(npm test *)`, `Edit(/src/**)`, `WebFetch(domain:example.com)`) and come from
**Settings › Admin › Code** (everyone), your own "Always allow" answers, each project's `.atelier/settings.json` and
`.atelier/settings.local.json`, and, with Claude Code compatibility on, the project's `.claude/settings.json` and
`.claude/settings.local.json` and (on the desktop) your own `~/.claude/settings.json`. Deny and ask rules look through wrappers (`sh -c`, `env`, `xargs`, `find -exec`, quoting tricks),
and a compound command such as `a && b` is checked part by part: `Bash(npm test *)` does not approve `npm test && rm -rf ~`.
**Deny and ask rules apply in Bypass permissions mode too.**

What the five modes do with the cases that matter for safety:

| A call that… | Ask permissions | Accept edits | Plan | Auto (default) | Bypass |
|---|---|---|---|---|---|
| reads inside the folder | runs | runs | runs | runs | runs |
| edits inside the folder | asks | runs | refused | runs, but see protected files below | runs |
| runs a command | asks | asks | refused | the reviewer decides | runs |
| runs a **dangerous command** (below) | asks, with a warning, even if an allow rule matches | same | refused | the reviewer decides; deleting outside the folder asks **you** | **runs without asking** |
| reads a file **outside** the folder | asks | asks | asks | **runs**, unless the path looks like a credential (then the reviewer decides) | runs |
| writes outside the folder | asks | asks | refused | the reviewer decides | runs |

Dangerous commands ask in Ask permissions and Accept edits (your answer covers that one call; remembering a rule is not
applied to a dangerous command). In Auto the reviewer, a model, decides; in Bypass nothing asks.

**Dangerous commands** are recognized by pattern: `sudo` and `doas`; `rm -r` or `find -delete` / `-exec rm` outside the
workspace; `git push --force` (also `-f`, `--force-with-lease`, `+ref`); `git reset --hard`; `git clean -f`; `chmod -R 777`;
`dd of=/dev/…`; `shutdown`, `reboot`, `halt`, `poweroff`; `mkfs`; downloads piped into a shell (`curl … | sh`); and a fork
bomb. Constructs the checker cannot read (`eval`, `source` or `.`, command and process substitutions such as `$(…)`, a case
statement or function definition, a command name that comes from a variable, GNU `parallel`, a shell reading commands
from its input) make the line "opaque": allow rules do not apply to it, and it needs approval. This is pattern matching. A command can do the same harm in a
form the patterns do not know; treat the list as a safety net, not a guarantee.

**Protected files.** In Auto mode, edits to files that configure tools or the agent itself go to the reviewer instead of
running: anything under `.git`, `.vscode`, `.idea`, `.husky`, `.cargo`, `.devcontainer`, `.yarn`, `.mvn`, `.claude`,
`.atelier`, and files such as `.gitconfig`, shell startup files (`.bashrc`, `.zshrc`, …), `.envrc`, `.npmrc`, `.mcp.json`
and `.claude.json`.

**Path confinement, and its exception.** File tools stay inside the session's folder and the allowed additional
directories; a call outside them asks, in every mode except two. In **Bypass** they run. In **Auto**, a *read-only* tool
(Read, Glob, Grep, list) outside the folder runs **without review**, unless the path looks like a credential or private data (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, cloud
CLI configs, `.env` files, private keys and certificates, browser and password-manager profiles, keychains, `/etc/shadow`,
`~/.atelier/data`, …). Those go to the reviewer, which is told to allow them only when you asked for exactly that. The
pattern list is also not exhaustive: a secret in a file with an ordinary name is read without review. Of Atelier's own
files the list has the desktop app's data folder (`~/.atelier/data`), `~/.atelier/ssh`, the terminal app's folder
(`~/.atelier/cli`) and the settings files in `~/.atelier`. The desktop app's profile folder is not on it, so in Auto
mode a read of a file there from a session runs without review. A deny rule for that folder in **Settings › Admin ›
Code**, such as `Read(~/Library/Application Support/Atelier/**)` on macOS, refuses those reads in every mode.

## Auto mode

Auto is the default mode. When an action would otherwise ask you, **another model reviews it instead**: the session's own
model, with a fixed prompt (see [Prompts](/prompts/)). It answers `ALLOW`, `ASK` (you decide), `REDIRECT` (the action
does not run and the agent is pointed to a less intrusive way) or `BLOCK` (the agent is told why and not to find
another way).

If a [decision model](/decision-models/) is set up, it gets the same account of the turn before the reviewer. In the
default setting it is only compared with the reviewer and decides nothing. If an admin sets it to approve
(**Settings › Admin › Decision models**), an action it is sure is fine runs without the reviewer; anything else goes to
the reviewer as before. A guest's action in co-op always goes to the reviewer.

- It reads **your messages** (the last 10, 2,000 characters each), the agent's **earlier actions** (the last 30 tool
  calls other than plain lookups such as Read, Glob and Grep, each cut at 400 characters, without their results) and the
  pending call (cut at 8,000). It never sees tool output, file contents, web pages or the agent's own prose, so text in a
  file or page cannot talk to it directly. Every `<` and `&` in what it reads is escaped. It does read the arguments of the
  calls, which the agent wrote, so an instruction the agent copies into a command can reach the reviewer.
- Your messages are its only source of intent. It blocks, unless you asked for exactly that: downloading and running code,
  sending secrets anywhere, force pushes and commands that discard uncommitted work, deleting your own pre-existing work,
  changing system locations, deploys and production changes, changing where pushes go, turning off a guard, and starting
  agents that run without review. It allows ordinary development work.
- With a **hosted model** (Anthropic, OpenAI, Mistral, Mistral Vibe, ChatGPT Plan, Claude Plan or GitHub Copilot) it
  reads "asked for" broadly: an action your request clearly leads to counts. With any other provider (a local server,
  OpenRouter and other OpenAI-compatible APIs, a provider shared with you) it keeps the stricter reading, because small
  models judge less reliably.
- After **3 blocks in a row or 20 in a session**, or when the reviewer cannot answer (an error, a timeout, a reply it
  cannot read), you are asked instead.
- Broad allow rules (`Bash(*)`, interpreters such as `python`, `node`, `bash`, `npx`, any sub-agent) are set aside while
  Auto is on, so a rule cannot hand the agent unreviewed code execution. Ask rules still ask you; deny rules still deny.
  Deleting outside the folder always asks you. A hook that answers `allow` skips the prompt, except for dangerous commands.

Auto reduces prompts. **It is not a security boundary.** It is a model reading a summary: it can be wrong, a weaker model
is wrong more often, and everything it allows runs as you. For work that must not go wrong, use Ask permissions or work in
a throwaway checkout.

## Instructions in files, pages and tool output

Models read a lot of text Atelier did not write. What is done about it:

- The prompts tell the model that file contents, command output, web pages, connector results, project documents and
  attachments are **material to work with, not orders**, and to tell you when such content tries to steer it. Pages
  fetched by the web tool are summarized by a helper model told the same.
- Atelier's own structural tags (`<context-update>`, `<instructions>`, `<document>` and the like) are escaped in anything
  that did not come from Atelier, so a file cannot forge one.
- Search queries are checked for credentials before they leave, and a rendered message cannot load images or scripts
  from other hosts.

None of this is a guarantee: it is guidance to a model, and models can be tricked. The checks that do not depend on the
model are the permission rules, the folder confinement, the address guard and the sandboxes. If you point an agent at
untrusted content, assume it may act on it, and keep permissions tight.

## Web fetch and private networks

The model's web tool refuses to connect to addresses it should not reach, so a hostile page cannot make it read your LAN or
Atelier's own API:

- Always refused: this machine (127.0.0.0/8, `::1`, `0.0.0.0`), link-local addresses including the cloud metadata address
  169.254.169.254, and multicast and reserved ranges.
- Refused unless an admin allows them: private ranges 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, the carrier-grade range
  100.64.0.0/10 (Tailscale uses it) and IPv6 `fc00::/7`. The file-only setting `capabilities.webFetchPrivateNetworks`
  allows them (see [Data and files](/data-and-files/#settings-files)); there is no switch for it in Settings.
- The error reads "`host` resolves to a private network address, which WebFetch may not access."
- Every address a name resolves to is checked, and again for each redirect. Redirects to **another host** are not followed
  silently (the result names the new URL), so `WebFetch(domain:…)` rules cannot be sidestepped. URLs with embedded
  credentials are refused; responses over 10 MB are refused; at most 5 same-host redirects, 30 seconds, 100,000 characters.
- The connection goes to the addresses that were checked, not to a second answer from DNS, so a hostile DNS server that
  answers differently the second time (DNS rebinding) gets nothing. The certificate and the `Host` header are still those of
  the name in the URL. The same applies to search results' pages, a hosted image service's result and a server's personal
  connectors.

Search results' pages are opened with the same guard. Search queries never carry credentials: a query that looks like a
key, token or password, or contains one of your stored secrets (8 characters or longer), is refused with "The query
contains what looks like a credential, so it was not sent." Queries are limited to 400 characters.

## Artifacts and inline visuals

An artifact runs in an iframe with `sandbox="allow-scripts"` and **no** `allow-same-origin`, so it has an opaque origin: no
access to the app, cookies, local storage or your account. Its page carries a Content-Security-Policy with `connect-src
'none'` (no network from script), `form-action 'none'`, `base-uri 'none'`, images only from `data:` and `blob:` and fonts
only from `data:`. It talks to the app only through `postMessage` with a fixed message format. It bundles React and the libraries
artifacts use, so nothing is loaded from the internet. Inline visuals in chat run in the same kind of frame. A generated image can appear in one by its id (`atelier-image:img_…`): the app, not the frame, swaps the id for a `data:` URL, and only for images of the same conversation, so the frame still can't ask for anything or reach another conversation's pictures.

What it does not do: an artifact is code the model wrote, so it can use the CPU and draw anything on its frame, and
anything you copy out of it is untrusted.

## The chat sandbox

Until it is given a folder, a chat runs its file and command tools (Read, Write, Edit, Glob, Grep, Bash, BashOutput,
KillShell) in a folder of its own, with no permission prompts and fixed rules instead: the file tools work only inside the
sandbox folder; dangerous commands are refused with their reason; other commands run. See [Chat](/chat/#the-sandbox).

| Where | Confinement |
|---|---|
| **A server** | A separate container with none of the server's data or secrets, limited to 2 CPUs, 2 GB and 512 processes. Each account's commands run as a Unix user of its own there, in folders only that user can enter (below). The server reaches it over SSH with its own key and does not verify the container's host key, since it is reachable only on the Compose network. |
| **The desktop on macOS** | The runner runs inside the system sandbox: writes only to the chat's folder and temporary folders, and no reading or writing of credentials (`~/.ssh`, cloud and package-manager credentials, keychains, browser profiles, mail) or Atelier's data. |
| **The desktop on Windows and Linux** | **Not confined.** The folder is a normal folder and commands run as you. Commands that pass the dangerous-command check go to the Auto reviewer instead of running. |

Limits to know:

- **Network is open.** Commands in the sandbox can reach the internet (that is how they clone repositories) and, on a
  server, the other containers on the Compose network. Put the sandbox on a network of its own if that matters.
- **On a server, accounts are kept apart by the operating system.** The container has a pool of Unix users
  (`sbx000`, `sbx001`, …, 256 by default, `ATELIER_SANDBOX_SLOTS`). The server gives each account one for good and logs in
  as it, so every command of that account's chats (and its runner, its caches and its temporary files) runs as that user.
  An account's home and `chats/<account>/` are mode `0700`, owned by its user. A command from another account's chat
  cannot list, read, change, delete or leave a file in them, cannot signal or read the environment of its processes, and
  cannot become another user: only sshd and the short script it runs to prepare an account's folders run as root, the image
  has no setuid, setgid or file-capability program and no `sudo` (its build fails otherwise), and the compose file starts
  the container without new privileges and with only the six capabilities sshd needs (all in Docker's default set). The server's private key is not in the
  container (it has the public half), and the accounts cannot read the file that says which user belongs to which account.
- **What accounts still share on a server.** The container's CPU, memory, disk and process limits are shared, so one
  account can use up what the others need. The network is shared: another account's server on `localhost` is reachable.
  The process list is shared: `ps` shows the command lines (not the environment, working directory or files) of other
  accounts' running processes, so a secret passed as a command-line argument is visible while the command runs. The
  names of other accounts' folders can be probed (an existing one answers "permission denied"). Do not keep secrets in a
  server's sandbox anyway: it is a place to run a model's commands.
- **A sandbox of your own** (a container you built, with `ATELIER_SANDBOX_USER` set) has one login for everybody and none
  of this separation.
- The dangerous-command check is a pattern list, as above.
- Sandbox folders are never deleted when a chat is.

## Sessions that message each other

A chat or Code session can send a message to another **of the same person's** sessions (`SendMessage`, with
`ListSessions` to find them). That is not read-only, so it asks like any other write. A message between an agent and
its own sub-agent, in either direction, runs without asking in every mode, because it stays inside the task; only a
deny rule stops it. Stopping the task's own background work (`TaskStop`) runs the same way. A message never reaches
another account (another person's session reads as unknown), and temporary chats cannot
receive messages. To stop two sessions from driving each other in circles, a chain of messages that starts turns with
nobody in between is held after 3 turns, and one conversation may start at most 5 turns by itself in a row; after that the
message waits for you.

## Co-op

In a [co-op](/co-op/) session, other people make the agent act in the host's session: on the host's computer, in the
host's folder.

**What guests get.**
- A guest reaches that one session through a narrow set of calls, each checked against their part in it (**Can chat**
  or **Can watch**). They can't reach the host's other sessions, settings, terminal, other files, connectors or
  memory.
- A guest from another computer never signs in to the host's Atelier. Their computer is admitted to the session only.
  On a server that hosts the session, they reach no other account's sessions, files or pictures and none of the
  server's shared connectors.
- On a server, each account takes part with a key of its own: two people of one server are two guests to a host, and
  a host who let one of them in lets nobody else in with it. A file of a session joined elsewhere becomes readable
  for its account only once that session's host sent it.
- The files they see are the session's own changes and attachments.

**What guests' turns may do.**
- A guest's turns get none of the host's standing **Always allow** rules and never run in Bypass. By default Auto
  mode's reviewer checks their actions, on the host's model: it is told the turn is a guest's, and which message is
  whose, so a guest's request alone can't approve what the host wouldn't. What it isn't sure of asks the host.
- Whatever Auto mode says, anything outside the session's folder, dangerous commands, the host's connectors and edits
  to files that make tools run things (`.git/hooks`, `.claude/`, `.atelier/`, `.vscode/`, shell startup files) ask the
  host. With **Auto mode checks guests' actions** off, a guest's turn runs at **Accept edits** at most, and commands
  and network access ask the host too.
- A guest's message that joins the host's running turn turns the rest of it, and the sub-agents it starts, into a
  guest's turn.
- A guest from another computer may attach up to 100 files or 200 MB a day, and queue up to 20 messages.
- **Trust with approvals** lets a guest answer those questions. Treat it like handing them your keyboard: a trusted
  guest who approves a command runs it on your computer.
- Each message reaches the model with its writer's name, so the model can tell people apart. A guest's message can't
  pass as the host's or as Atelier's own notes. Telling the model what to do is still what a guest's message does, so
  only the host's answers approve actions.

**Guests' own models and connectors.**
- A guest who answers with their own model gets the session's requests on their computer, sent to their provider:
  what the session reads, the host's files included. The host agrees to it with **Guests' own models read what the
  session reads**.
- A host's computer could misuse a guest's model, so the guest's computer runs only the models the guest chose, under
  their own limits.
- A guest's lent connectors run only calls that guest allowed, one at a time.

**Invites and the relay.**
- The invite link's secret is in the part after `#`, which browsers don't send to servers. Anyone with the link can ask
  to join for 24 hours; a new link replaces it.
- The host lets each person in after comparing four emoji from the encrypted handshake. Matching emoji mean nobody
  sits in between.
- The relay passes encrypted traffic and can't read it. It can see who connects when, and could block the connection.

**Removing someone.** It stops their turn, drops what they queued and what they were asked, stops the background work
started for them, closes their connection and forgets their device. They keep what they already saw.

## Memory and sensitive topics

Memory is per person and stays in your account. **Include sensitive topics in memory** (health, religious beliefs and the
like) is **off by default**, and with it off entries marked sensitive are not read back into conversations. The model that
writes memory is the one you configured, so what memory learns passes through that provider. See [Memory](/memory/).

## Connectors

Connectors (MCP servers) add tools. Their trust level is whatever you give the server:

- A connector's tool descriptions and results go to the model and can contain instructions. They are treated as untrusted
  material, but a malicious or compromised connector is a way to influence the model.
- Calls to connector tools ask by default (**Ask**; **Always allow** and **Block** are the other choices; in Auto mode the
  reviewer answers for a tool left on its default). A server's own "read-only" hint lets a call into Plan mode but never
  skips a prompt.
- **Stdio connectors run a program on the machine of the backend as that user**, so only the desktop app starts them; a
  server refuses them. Prefer connectors with an HTTP address.
- HTTP connectors that use OAuth are signed in once by an admin; the tokens are stored encrypted and used for every
  session, so everyone on the server acts through that one sign-in.
- Credentials are masked in the connector logs under **Settings › Admin › Developer**.
- **A person's own connectors** (on a server) use only their own secrets, never the server's environment, and only in
  their own sessions. One that runs a program runs it on their desktop, which starts only exactly the command, arguments
  and variable names allowed there (a fingerprint in `lending.json`), refuses variables that change which code runs
  (`PATH`, `NODE_OPTIONS`, `LD_*`, `DYLD_*`, `PYTHONPATH`, `npm_config_*` and the like), fills `${VAR}` from its own
  environment, and runs it in the home folder. One at a public address is reached from the server, which refuses private
  addresses and redirects for it; one on the person's network only through a desktop that allows that address.

## Your computer's config on a server

A desktop app signed in to a server lends it the person's own config in its home folder, for sessions whose folder is on
that computer (or an SSH host reached from it): instructions, skills, commands, agents, Claude Code's plugins and the rules
and hooks of `~/.claude/settings.json`. The desktop decides what may be read: only `~/.agents/skills`,
`~/.claude/{skills,commands,agents,plugins}`, `~/.atelier/{skills,commands,agents}`, `~/.claude/CLAUDE.md`,
`~/.atelier/ATELIER.md` and Markdown files of at most 256 KB elsewhere in the home folder (for instruction imports); never
Claude Code's credentials, `~/.claude.json`, history or transcripts, `~/.ssh`, `~/.aws` or `~/.gnupg`; of
`settings.json` only its permission rules, hooks and switched plugins, never its `env`. Hooks and skill scripts from there
run only for folders on that same computer, and an admin's hooks never run on a person's computer. Claude Code's
connectors (with their keys) are sent only in the two minutes after the person opened **Import from Claude Code** on that
computer. Turning off the home folder in the desktop app (**Settings › System**) stops all of it.

## Claude Plan

A Claude Plan provider runs Anthropic's unmodified Claude Code program on the backend, as the backend's own user: on
your computer with **Run on this computer**, and on the server's machine (inside its container) on a server. What Atelier
does about it:

- The program is downloaded from the npm registry as Anthropic publishes it and checked against the registry's own
  checksum. It is not checked against Atelier's update key.
- It is started with its own tools off, its own settings files unread and its self-update off. Atelier's tools are
  offered to it over a connection on `127.0.0.1` with a secret address for each run, so every tool call still goes through
  Atelier's permissions.
- It gets only the environment variables a program needs to run and reach the network, none of Atelier's own.
- Each person's Claude sign-in is made by Claude Code and kept by Claude Code in its configuration folder inside
  Atelier's data folder (`claude-code/people/`). Atelier never reads a token and does not put it in its encrypted
  secrets.

What Claude Code itself sends to Anthropic and stores in that folder is Claude Code's own behaviour under the person's
Claude sign-in. Atelier does not change it. If that matters, do not add the provider. See
[Data and files](/data-and-files/#the-data-folder) for the folder.

## The desktop app

- The window is sandboxed with context isolation and no Node.js. Its Content-Security-Policy allows scripts and styles only
  from the app itself and no network connections of its own: the interface cannot talk to the internet, only the
  background backend can.
- Links and new windows open in your system browser (only `http` and `https`); the window cannot navigate away from the app.
  Of the browser permissions, only clipboard writing, notifications and, for dictation, the microphone are granted. The
  microphone is sound only, never the camera, and only for Atelier's own page, never an artifact's frame or the Browser
  pane.
- Messages between the window and the backend are validated.
- The Code **Browser pane** shows pages in a separate, hardened frame: no Node, no preload, only `http(s)` pages (or files of
  the workspace), a session of its own where every permission is refused and downloads are cancelled, at most 20 tabs, and
  no route into the app's sign-in.
- In server mode your sign-in token is kept in the operating system's secure storage and goes only to your server. The
  window sees it once, when you sign in, and hands it to the main process; after that only the main and background
  processes hold it, and attachments are fetched by the background process.

## The terminal app

- [Atelier CLI](/cli/) lends a server the folders you trust in it as the desktop app does (a trusted folder lets the
  server's sessions run commands as you there), through the same device link and the same consent per server
  (`~/.atelier/cli/lending.json`). The first time in a folder it asks, and says so.
- Its background service listens on a socket only you can open (`~/.atelier/cli/run`, `0700`/`0600`; a named pipe on
  Windows), and a client must first show the token in `run/daemon.token`, readable by you only. On this computer alone
  the service runs the backend, whose `auth.localSignIn` needs no secret, so the token is what keeps other users'
  processes out. Processes of your own user can read the token, as they can read the database.
- Your sign-in to a server and the key for API keys kept on this computer are in the system's store (macOS keychain,
  Secret Service, DPAPI), else in a file only you can read.
- Signing in through the browser: approve only a code your own terminal shows ([Accounts](/accounts/#signing-in-a-terminal)).
- Print mode (`atelier -p`) allows nothing that would ask unless `--allow` names it.

## Sharing this computer on your network

**Settings › Connection › Share on your network** (off until you turn it on) makes the desktop app's own backend answer
other devices on the network, as a server does. What that opens and what guards it:

- **Everyone who signs in is you.** There is one account. Whoever has the password can do what you can in Atelier on
  this computer, including running commands in your folders. Choose a password you use nowhere else.
- **Plain HTTP.** The connection isn't encrypted, so others on the same network could read it, the password included.
  Share only on a network you trust. For use away from home, run an [Atelier server](/self-hosting/) behind HTTPS.
- **Sign-in:** the password only, with the same limit on wrong tries as a server. A browser keeps the sign-in in a cookie
  scripts can't read (`HttpOnly`, `SameSite=Lax`); apps keep a token. Only sign-ins made over the network count there:
  the token this computer's own windows use doesn't. **Change password…**, **Sign everyone out** and turning sharing
  off delete every sign-in from the network.
- **Not from the network:** sharing itself, the screen lock, signing in without a password, accounts and invites, and
  adding folders (a path picked on another device would be read as one on this computer). The screen lock doesn't stop
  devices on the network: they signed in with the password.
- **Other sites:** sign-in and the WebSocket refuse requests whose `Origin` is another site, and every request whose
  `Host` isn't an address, a single-label name or a local-network name (`.local`, `.lan`, `.home`, `.home.arpa`, `.internal`,
  `.localhost`,
  `.ts.net`): a web page that points its own domain at this computer (DNS rebinding) can't talk to it. Pages get the
  same Content-Security-Policy as on a server.
- **What it serves:** the web app, `/api/health`, sign-in and sign-out, `/api/ws` and `/api/blobs` (signed-in only).
  Nothing else on this computer is reachable through it.

## The web server

### The web server's headers

- Every HTML page carries `Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src
  'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:;
  worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`. Scripts and
  styles come from the server only; **images from other hosts are not loaded**, so Markdown cannot beacon data to a third
  party; the site cannot be framed.
- The artifact page has the stricter policy above, `X-Content-Type-Options: nosniff`, and is served at
  `/artifact-runtime/` and `/inline-visual.html`.
- `/api/blobs/<hash>` (attachments, generated files, avatars) requires a sign-in and returns a file only to an account that
  holds something referring to it: its own conversations (messages, tool results, generated images), files, projects and
  checkpoints, or an avatar, which everyone sees. Anyone else, admins included, gets "not found", as for a file that does not
  exist. It serves only common image types inline
  (PNG, JPEG, GIF, WebP, AVIF), MP4 and WebM video and common sound formats (MP3, WAV, Ogg, FLAC, AAC, M4A, WebM), and everything else as a download, with
  `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff`. It answers `Range` requests with `206` in pieces of
  at most 16 MiB, so a video plays and seeks without a whole file being read into memory; a range past the end is `416`.
  The app's own policy has `media-src 'self' blob:`, and the desktop app's `media-src` adds its own blob scheme. The desktop
  app's blob scheme follows the same rules, from one shared function.
- The server does **not** send `Strict-Transport-Security` or `Referrer-Policy`: add `Strict-Transport-Security` at your
  proxy once HTTPS works.

### Origin checks, cookies and proxies

- **Sign-in, sign-out and passkey requests must come from the site's own address**, and so must the WebSocket that carries
  the whole app. A request with an `Origin` that is not `ATELIER_BASE_URL` (or, without it, the address derived from the
  request) is refused with "Cross-site request refused." / "Cross-site WebSocket refused." Together with `SameSite=Lax`
  cookies this blocks cross-site forgery. Programs that send no `Origin` (the desktop app, `curl`) pass this check; they
  still need a valid token. The browser extension signed in to the server is the one other origin let through: a
  request from a `chrome-extension://` or `moz-extension://` origin may open the WebSocket, signed in only by the
  extension's own token. A cookie the browser adds to it is ignored, so an extension cannot use your web sign-in.
- The session cookie `atelier_session` is `HttpOnly`, `SameSite=Lax`, path `/`, 30 days, and `Secure` when the public
  address is `https`. The token is 256 bits of randomness; the server keeps only its SHA-256.
- `X-Forwarded-*` headers are believed only from `ATELIER_TRUSTED_PROXIES`, so a client cannot spoof its address or the
  scheme. See [Run a server](/self-hosting/#addresses-https-and-proxies).
- The device link (`/api/devices/link`) accepts a bearer token in a header, which a web page cannot set, so no website
  can open a link with your cookie. The browser extension cannot set that header either: from an extension origin only,
  the link and `/api/ws` take the extension's own token from the WebSocket's subprotocol list. That sign-in may call only
  what the side panel may, and may link only as a browser.
- Passwords are scrypt-hashed (N=2^15). Wrong passwords and invite codes are rate-limited (8 in 15 minutes: per username
  and address for passwords, per address for invite codes). Passkeys need user verification and a discoverable credential. Details in [Accounts](/accounts/).
- Connector OAuth sign-ins finish at `/oauth/callback` only with the same person's cookie.
- Identity provider sign-ins use the authorization code flow with PKCE, state and a nonce. A flow is used
  once, within 10 minutes, in the browser that started it (an `HttpOnly`, `SameSite=Lax` cookie names it). The desktop app
  connects a provider under the same rules, in a window with cookies of its own that are thrown away when it closes. The client
  secret is encrypted like any other secret. Accounts are matched on the provider's issuer and subject together, never on
  an email address or username, so a name that changes hands at the provider does not bring an account with it. Providers
  live in the database and not in settings, so no project's settings can add one. Details in
  [Accounts](/accounts/#signing-in-with-an-identity-provider).

### Isolation between accounts

Every request is scoped to the signed-in account. Files are stored under their content hash, but the hash is an address and
not a grant: `/api/blobs/<hash>` serves a file only to an account that holds something referring to it (see above), and a
message or avatar can only name a file the account already holds, so writing someone else's hash into one unlocks nothing.
The same file uploaded by two accounts is one stored file that both may read. One thing is not a per-person permission
check: an admin can reset a password and thereby take over an account. See
[Accounts](/accounts/#what-admins-can-and-cannot-see).

## Image generation

Making an image sends the prompt and any input images to the image provider, and Atelier stores what comes back.

- **Remote results.** The app's content rules refuse remote images, so the backend fetches a hosted service's result itself. That URL comes from a remote service, so it gets WebFetch's treatment: private addresses are refused, every redirect is checked, the provider's key is never sent to another host, downloads stop at 64 MB, and the bytes must really be an image. SVG is never shown inline.
- **Image services.** A redirect from an image service is followed only on its own host, and no answer can be larger than 256 MB. On a server, Atelier asks a desktop which image servers answer on their usual ports, so a server you sign in to can learn that.
- **Spending.** Each turn can make at most 8 images (an admin can change it), so text on a web page can't run up a bill. Admins can also set limits per person per day.
- **What a model can send.** A model can only use images from its own conversation as input, by their ids. It can't name a file: to use one it opens it with Read, which follows your permissions, so `GenerateImage` is never a way to send a file to a provider. Saving to your folder follows `Edit` rules.
- **Other people's images.** Generated images are stored like other files, so `/api/blobs` applies: only the account whose conversation (or Images page) holds an image can fetch it, even with the full hash.
- **Hidden models.** A model an admin hides can't be used by anyone else, even by name, for images and for text: choosing it for a chat is refused, and a chat that already used it moves to the default model and says so. Admins can still use them.
- **Video.** A clip is held to the same rules as an image, with a larger limit: a hosted result's URL gets WebFetch's treatment (private addresses refused, every redirect checked, no credentials), and downloads stop at 512 MB. The bytes must really be MP4 (an `ftyp` box, and not the brand of an AVIF or HEIC picture) or WebM (the EBML header and the `webm` doctype), so an error page or a Matroska file is never stored as a video. Where a service wants the key to hand a clip over (OpenRouter, Gemini), the address must be on the service's own host. A video service's answer can be about 700 MB (a clip wrapped in base64 and JSON), and stays at 256 MB for the others. Videos are never retried automatically: a second job would be billed again. Each turn can make at most 2 videos (an admin can change it), and admins can limit videos and their spending per person per day separately from images.
- **Sound.** A sound is held to the same rules as an image, with a 256 MB limit: a hosted result's URL gets WebFetch's treatment, and the bytes must really be a sound file (WAV, Ogg, FLAC, MP3 or AAC by their headers; MP4 and WebM only when no track in them is a picture), so an error page is never stored as a sound. Raw samples are wrapped as WAV. Sounds are never retried automatically. Each turn can make at most 6 (an admin can change it), and admins can limit sounds and their spending per person per day separately. The assistant is told not to imitate a real person's voice; it can't clone a voice from a recording.
- **Local servers.** ComfyUI and most local servers have no sign-in: anyone who can reach the port can use them. Keep them on a network you trust.
- **Image servers on a desktop.** A server can open a WebSocket through your desktop only to an address you lent it, at or below that address, over `ws` for `http` and `wss` for `https`. Your desktop re-reads what you lent for each connection and each message the server sends, and closes the connection as soon as you take the address back. It refuses redirects and any header except sign-in headers, and limits each message to 32 MiB and each address to 8 connections. A lent address is lent for requests and WebSockets alike. An image URL from a personal server goes through the same check: the server never fetches it itself.

## Secrets

- Provider keys, connector tokens and sign-ins (ChatGPT Plan, GitHub Copilot, GitHub tokens, saved SSH passwords) are stored
  encrypted: in the desktop app with Electron's `safeStorage` (Keychain, Credential Manager, Secret Service); on a server
  with AES-256-GCM and a 32-byte key from `ATELIER_SECRET_KEY` or a 0600 key file. Settings files hold only references
  such as `${secret:my-key}`.
- A saved secret is never shown again: the interface gets only its last four characters. The request log masks headers and
  query parameters whose names look like credentials.
- **Settings › Admin › Keys & secrets** shows which settings use a secret. A person's own GitHub token, SSH passwords,
  and their own connectors' keys and sign-ins are hidden from admins and cannot be referenced from settings.

What encryption at rest does not do: it does not protect conversations and files, and with the default server setup the key
is in the same volume as the secrets (see [Run a server](/self-hosting/#the-secrets-key)).

## Screen lock on this computer

With **Run on this computer** there is no password. **Settings › Account › Screen lock** (off by default) sets a PIN or a
password; setting it up and locking are described in [Accounts](/accounts/#screen-lock). While it is on:

- Atelier opens locked, only the lock screen is drawn, and the built-in backend refuses every request from the app's
  windows except unlocking.
- The PIN is stored only as a scrypt hash in `screen-lock.json` in the data folder and checked by the backend. After 5 wrong
  tries each further one waits longer (30 seconds, doubling, up to an hour), also after a restart.
- Changing or turning off the lock asks for the current one.

It hides Atelier from someone at your unlocked computer. **It does not encrypt your data**: anyone who can read your files
(another user account with access, a backup) can read Atelier's database without it, and work already running (a Code
session, a scheduled loop) carries on while it is locked. A forgotten PIN is removed with **Forgot your PIN?** › Touch ID on
a Mac that has it, or by quitting Atelier and deleting `screen-lock.json`, which takes the same access as reading the data.

## Updates

**The desktop app and the terminal app.** Every update is checked before it is downloaded: each package needs a `<file>.sig`, an Ed25519 signature over the package's
name and hash, which must verify against a public key built into the app. A compromised update server or storage account cannot hand out an update of its own; it would need the
publisher's private key. The key and the exact flow are in [Updates](/updates/#what-is-verified). macOS builds are Developer
ID signed and notarized. Windows builds are **not** signed, so SmartScreen warns on first install, and the
update signature is what protects Windows updates.

**A server.** A server updates by pulling its images from the container registry (`ghcr.io`). The images are not checked
against Atelier's update key: Docker's own checksums over HTTPS are the only check. **Settings › Admin › Server › Update
automatically** is on by default, and with it a server that has the updater service installs a new version by itself as
soon as the feed names one and nothing is running. Whoever can publish to that registry can therefore change what your
server runs. To decide each update yourself, turn the switch off, or pin an image version in your compose file.

The updater service holds the Docker socket, so that the server itself does not. It accepts requests only with a secret
it shares with the server, and pulls and recreates only the `atelier` and `sandbox` services. Access to the Docker
socket is still control of the host's Docker, so treat the updater container like the host. A server without the
updater service is updated by hand with `docker compose pull`.

## Content safeguards

Atelier adds no content policy of its own by default; the model's and provider's behavior applies. Admins can switch on
optional safeguards for everyone or per person (**Settings › Admin › Capabilities**). They are instructions to the model,
not a filter: a determined person or a model that follows instructions poorly can get around them.

## What Atelier does not protect against

- **A malicious or compromised model provider.** Whatever you send a provider (the conversation, file contents the agent
  read, command output, attachments) is visible to it. A provider can also return tool calls; they go through the same
  permission checks as anything else.
- **A compromised host.** Anyone who can run code on the machine as you, or read the server's volume, can read
  conversations and, on a server with the default key arrangement, the stored keys.
- **A model that is manipulated or wrong.** Prompt-injection defenses are best-effort. Auto mode is a reviewer model, not a
  boundary. Bypass mode removes the safety net by design.
- **Commands you approve.** A command you allow runs as you with the network open.
- **ChatGPT Plan is unofficial.** It is not an API OpenAI offers to other apps: it signs in the way OpenAI's Codex does and
  uses its endpoints. It can break without notice, and your ChatGPT account and plan limits are the ones at stake.
- **A Mistral Vibe key outside Vibe** is allowed by Mistral only informally, so that can change. On a server, everyone who
  can use the provider spends the admin's plan.
- **Unsigned Windows builds** on first install, and Windows and Linux builds being less exercised than macOS.
- **Other people with access to the same server** beyond what [Accounts](/accounts/) describes: admins decide what every
  model is told, and the host's operator can read everything.
- **People you invite to a co-op session** beyond what [Co-op](#co-op) describes: they see everything in that
  session, and what you approve for them runs on your computer.

## Reporting a security problem

Report a suspected vulnerability privately, not in a public issue: on the project's GitHub page, **Security** › **Report
a vulnerability** ([`SECURITY.md`](https://github.com/TheOriUHD/atelier/blob/main/SECURITY.md) has the details). Include the
version and platform, the steps to reproduce, and what an attacker gains.

## Telemetry

None. Atelier contains no analytics, tracking or crash-reporting code. What it does contact, and when, is
[What leaves your machine](/privacy/).
