---
title: Models
description: How the model list works in Atelier, from the picker and the defaults to per-model overrides for context length, tool calling, vision and prompt size.
---

Every model Atelier can use is a `provider/model` pair: the provider's ID from [Providers](/providers/), a slash, and the id
the provider uses (`ollama/qwen3:8b`, `anthropic/claude-sonnet-5-5`). Providers report their models; Atelier works out what
each one can do, and you can correct it. This page covers the picker and the **Settings › Admin › Models** page admins use
to shape it.

## The model picker

The model name sits in the composer's footer, with the [effort](/effort/) control beside it, in Chat and Code. Typing
`/model` opens the same list.

- **What it lists:** visible models from enabled providers.
- **Grouping and order:** grouped by provider (the name shows only when more than one provider has visible models). Favorites
  come first, then models in their configured order, then by name. A favorite pulls its provider's group to the top.
- **The line under each name** gives the context size, then `vision`, `reasoning`, `prompted tools` or `no tools`, and
  `free`, for example `200K context · vision · reasoning`.
- **Changing the model** in an existing conversation applies from the next message.
- **Nothing to pick:** an admin sees **Add a provider**; everyone else sees **No models available** ("Ask an admin to connect
  a provider.").

Admins decide what the list contains; other accounts only receive the visible models.

## Which model a new conversation starts on

| Where | It starts on |
|---|---|
| **Chat** | Your **Default model** in **Settings › General**, if it is still visible. Otherwise the admin's **Default model for everyone**, otherwise the first visible model. A chat in a folder starts the same way. |
| **Code** | The model you last picked in Code, if it is still visible. Otherwise the admin's **Default model for everyone**, otherwise the first visible model. |

The **Default model** in Settings › General is yours alone and applies to new chats (unset: "Server default (*model name*)").
Picking a model in a chat changes it too, and picking one in Code is remembered for Code, while **Start with the model I
used last** is on, which it is by default (see [The model you used last](#the-model-you-used-last)).
The admin's **Default model for everyone** (unset: "First available model") is under **Settings › Admin › Models › Defaults**.

A default can also be set for Code alone in the settings file (`models.defaults.code`); it wins over **Default model
for everyone** in Code. Settings does not offer it. `models.defaults.work`, Cowork's, is no longer used: former Cowork
tasks carry on with Chat's default.

A default whose model is gone (provider removed or switched off, or the model hidden) shows a warning, and new conversations
fall back to the next choice. Settings › General says "This model is no longer available. New chats start with the server
default (*model*) until you choose another."; Admin › Models says the same with "the first available model".

Connecting your first provider on the setup screen sets **Default model for everyone** to that provider's first model, unless
a default exists.

## Small model

**Small model** (Settings › Admin › Models › Defaults) does the short background jobs:

- conversation **titles**,
- the **summaries** written when a long conversation is compacted,
- **memory** updates and imports,
- the answers WebFetch extracts from a page,

Unset, it reads **Same as the chat**: each conversation's own model does the work. If the small model is gone, hidden or its
provider is off, titles, summaries and page answers use the conversation's model; memory tries the small model, the
conversation's model, your default model, the server's default and the first available model in turn.

When the small model and the conversation's model are on the same server and that server holds one model at a time (the
default for a model server on your computer or network), Atelier uses the conversation's model for these jobs instead,
because swapping models costs more than it saves. The small model is used when it lives on another server, or when **Models
at once** on the provider is 2 or more. Sub-agents with their own model follow the same rule. See
[Sharing a GPU](/providers/#sharing-a-gpu).

## Settings › Admin › Models

### Defaults

**Default model for everyone** and **Small model**, as above. Both choose from the visible models only.

### Available models

One block per provider, even one that lists no models (so you can add one by id). Each block shows "*N* enabled · *M*
available" and has:

- **Enabled** lists the visible ones. **Browse catalog** lists everything the provider reported, hidden ones included;
  turning on **Visible** adds a model to the Enabled list.
- A search box and the first 20 models; **Show 20 more** and **Show all** add rows under them.
- **Add model by id**: for a model the provider does not report (a router's `glm-5.3-flash-free`, say). Enter the id the
  provider uses, without spaces; an id already in the list is refused. Its ⋯ menu has **Remove**; models the provider
  reports can only be hidden.

<!-- screenshot: Settings › Admin › Models with an OpenRouter block on Browse catalog -->

Each model is one row:

| Column | What it does |
|---|---|
| Name | Editable in place; **Enter** or leaving the field saves. Empty restores the detected name. |
| **Context** | The context window in tokens (for example `32K`, `200K`, `1M`). Under it, a provider with a memory budget says where the calculation stands: **Calculated**, **Doesn't fit the budget**, **mamba9 not supported** (the architecture's name), **Metadata unreadable**, **Size unknown**, **Not applicable** or **Not calculated** (see [Context length](#context-length)). Hover it for the reason. |
| **Capabilities** | **Tools**, **Prompted tools**, **No tools**; **Vision**; **Reasoning**; **Free**. |
| Star | Favorite: sorts first in the picker. |
| **Visible** | Whether the model appears in the picker. Hiding deletes nothing. |
| ⋯ | **Edit overrides…**, **Calculate context** (reads that one model from its server again and applies the memory budget), **Probe tool calling**, and **Remove** for models you added by id. |

### Aliases

Agent definitions written for Claude Code say `model: opus`, `sonnet`, `haiku` or `fable`. **Aliases** lets you choose which
of your models each name means. When a sub-agent's definition names an alias, it runs on that model; an alias that is
**Not set**, or a definition without a model, uses the model of the session that started it. A definition can also name a
full `provider/model` ref directly. Aliases only matter for agent definition files (a `model:` line in an `agents` folder
under `.atelier`, or under `.claude` while Claude Code compatibility is on, which it is by default); see
[Customize](/customize/) and [Claude Code compatibility](/claude-code-compatibility/).

### Calculate all

**Calculate all** at the top of the list re-checks every enabled provider: it asks each server for its models again,
recomputes the context windows from the current memory budgets, and keeps your manual overrides. It ends by saying how many
models have a calculated context and why each of the others has none, for example "Calculated 22 of 24 models" with "1
doesn't fit the memory budget; 1 can't be read (mamba9)". When a provider could not be reached it names it and keeps that
provider's last calculation; when no provider has a memory budget it says so instead of claiming success.
Use it after pulling a new model, changing a memory budget, or restarting a model server. **Calculate context** in a model's
⋯ menu does the same for that one model, and says what came out.

## Edit overrides

⋯ › **Edit overrides…** opens a dialog for the model. Empty fields keep the detected value, which shows as the placeholder.

| Field | Values | Notes |
|---|---|---|
| **Context length** | A whole number of tokens | See [Context length](#context-length). |
| **Max output** | A whole number of tokens | The most one reply may use. |
| **Temperature** | 0 to 2 | Empty uses the provider's default. See [Temperature](#temperature). |
| **Tool calling** | Automatic, Native, Prompted, None | See [Tool calling](#tool-calling-native-prompted-none). |
| **Vision** | Automatic, Supported, Not supported | Whether images are sent to the model. |
| **Prompt size** | Automatic, Light, Standard, Max | See [Prompt size](#prompt-size). |
| **System prompt** | Text, up to 20,000 characters | Added after Atelier's own prompt whenever this model is used. See [A model's own system prompt](#a-models-own-system-prompt). |

Saving writes each changed field to the settings file under `models.overrides["provider/model"]`; clearing a field removes
it. A model's name, **Visible** and star are overrides too (`displayName`, `hidden`, `favorite`), and the file also accepts
`order` (a number; models sort by it after favorites, default 1000), which the page does not offer. It still accepts the
older `promptTier` (`full` or `compact`) as well; `promptSize` wins when both are set.

An override wins over what the provider reports and over Atelier's built-in knowledge. There is no override for the kind
of reasoning a model has or for PDF support. Prices are set in **Settings › Usage › Prices** (see [Cost](/providers/#cost)).

## How Atelier learns what a model can do

For each field, the first of these that has an answer wins: your **override**, then what the server **reports**, then Atelier's
built-in **catalog** (for Anthropic, OpenAI and Mistral ids, which do not describe themselves fully), then a **default**.

| Provider | Context window | Max output | Tools | Vision and PDFs | Reasoning |
|---|---|---|---|---|---|
| Ollama | The model's own `context_length`, at most 32,768, unless a memory budget calculates one | The smaller of the context and 32,768 | Native if the model lists `tools`; prompted if it lists capabilities without it; native assumed if the server lists none | `vision` capability | `thinking` capability: levels if Ollama lists them (gpt-oss: low, medium, high), otherwise an on/off switch |
| llama.cpp | The server's running `n_ctx` from `/props`; else the model's training context; else 32,768 | The smaller of the context and 32,768 | Native if the chat template supports tools; prompted if it does not; native assumed if the server does not say | `/props` modalities | A switch if the template reads `enable_thinking`; levels if it reads `reasoning_effort` |
| Basalt | The model's context from `/v1/models`, else 32,768 | The smaller of the context and 32,768 | Native | `/v1/models` input types | The levels `/v1/models` lists; a switch if there is only one |
| Radiance | The model's context from `/v1/models`, else 32,768 | The smaller of the context and 32,768 | Native, or prompted if the server says it takes no tools | `/v1/models` capabilities | The levels `/v1/models` lists, or a switch |
| OpenAI-compatible | The server's metadata fields, else 32,768 | The metadata's maximum, else the smaller of the context and 8,192 | Native if the metadata lists `tools` or says nothing; prompted if it lists parameters without `tools`; **No tools** on OpenRouter | The metadata's image and file input; off if there is no metadata | Levels (low, medium, high) if the metadata lists `reasoning` |
| Anthropic | `/v1/models` `max_input_tokens`, else the catalog, else 200,000 | `/v1/models` `max_tokens`, else the catalog, else 32,000 | Native | `/v1/models` capabilities, else the catalog | Effort levels, or thinking budgets on 4.5 and older |
| OpenAI | The catalog by id (for example 1,050,000 for GPT-6 and GPT-5.5, 400,000 for GPT-5.2), else 128,000 | The catalog, else 16,384 | Native | The catalog | The catalog's levels, none for GPT-4.x and GPT-4o |
| ChatGPT Plan | Your account's `context_window`, else the catalog, else 272,000 | The catalog's, else 128,000 | Native | Yes for images; PDFs where the catalog says so | The catalog's levels, else the ones your account lists |
| Claude Plan | What Claude Code reported after a reply, else the catalog, else 200,000 | What Claude Code reports, else the catalog, else 32,000 | Native | Yes, and PDFs | The levels Claude Code lists for the model; thinking budgets where it lists none |
| GitHub Copilot | The model's window, capped by its prompt limit plus output | The model's output limit, else 16,384 | Native | The model's `vision` | The model's reported levels |
| Shared with you | As the sharer's Atelier reports it | As the sharer's Atelier reports it | As reported | As reported | As reported |
| Mistral, Mistral Vibe | `/v1/models` `max_context_length`, else the catalog, else 32,768 | The catalog's, else 32,768, never more than the context | Native; prompted if the list says the model has no function calling | The list's `vision` or the catalog's; PDFs for models with vision | The catalog's levels or on/off switch; High only for a reasoning model the catalog doesn't know |
| A model added by id, or one not yet discovered | 200,000 for Anthropic and OpenAI, else 32,768 | 32,000 for those, else 8,192 | Native | Vision for those two only | Effort for those two only |

The catalog also supplies display names for known ids. A server that is offline when Atelier starts still has its models
listed, from the last successful listing.

## Context length

The context length is the number of tokens Atelier believes the model can hold. It decides:

- when **auto-compaction** happens (by default at 85% of the window, sooner if the reply would not fit), and how much room is
  kept free for the reply (at most a quarter of the window and 20,000 tokens);
- the context ring in Chat and Code, whose popover (**Context window**) reads, for example, `25k / 32k (78%)`;
- for **Ollama**, the `num_ctx` Atelier sends with every request, which is how a bigger window is actually requested.

For llama.cpp, Basalt, Radiance, LM Studio, vLLM and other servers Atelier only **reads** the window; it cannot change it. If you set a bigger
number than the server loaded the model with, requests that fill it can be refused or cut off by the server. When the server
says a request is too long, Atelier fits the conversation tighter and sends it once more; if that is refused too, the turn
ends with "The conversation is too long for this model". Raise the window where the model is loaded, then use **Test
connection** (or **Calculate all**) so Atelier reads it again.

Code warns under the message box when a model's window is under 16,000 tokens: "This model's 8k window is small for Code: long
tasks compact often. Raise it in Settings › Admin › Models." A turn whose summaries no longer make room (eight in a row leave the window
nearly full) stops with a message that says to raise the context length.

A reply is limited by **Max output**, by the effort (up to 32,000 tokens through Medium, 64,000 at High, the model's own
maximum at Extra and above) and by what is left in the window.

For the automatic sizing of Ollama windows from a memory budget, see [Local models](/local-models/#context-size-from-your-vram).

:::note
If you set an override on a calculated window, the override is what Atelier sends; hover **Calculated** to see "Effective
request context".
:::

## Tool calling: native, prompted, none

Atelier's tools (reading and editing files, running commands, searching, connectors) reach a model one of three ways:

- **Native**: the provider's own tool-calling interface, used by hosted models and by local models whose server reports tool
  support.
- **Prompted** (**Prompted tools** badge): for a model whose server or chat template has no tool support. Atelier describes
  the tools in the system prompt and the model writes each call as `<tool_call>{"name": …, "arguments": {…}}</tool_call>`.
  Atelier hides those blocks from the reply, repairs small JSON mistakes, checks the arguments against the tool's schema, and
  sends a call it cannot understand back to the model as an error. A model makes at most one call per message in this mode,
  and tool results come back as `<tool_result>` blocks.
- **None** (**No tools**): the model gets no tools and only talks.

Prompted tools are less reliable than native ones.

Atelier switches a model to prompted by itself when Ollama or llama.cpp report no tool support, when the server's metadata
leaves tools out, or when an Ollama model's tool schemas fail with "failed to parse grammar" or "failed to initialize
samplers" (remembered for that model until the app restarts).

### Probe tool calling

⋯ › **Probe tool calling** sends the model one request with a small `get_weather` tool and asks it to use it (a 60 second
limit). A native tool call records **Native**; anything else ("No native tool call; switched to prompted tool calling.", or
the error the server gave) records **Prompted**. The result is saved as the model's **Tool calling** override. A probe that
fails because the server is down also records **Prompted**; open **Edit overrides…** and set **Tool calling** back to
**Automatic**.

Use it when a server does not say whether a model supports tools (LM Studio, vLLM), or when a model answers with the call
written out as text instead of making it.

## Prompt size

Atelier writes its instructions to the model in three sizes:

| Size | What the model gets | For |
|---|---|---|
| **Light** | The rules only: at most twelve short numbered rules and one example call per core tool. Saves tokens and leaves room in a small context window. | Small and local models |
| **Standard** | The rules in full sentences, each with its reason, and every built-in tool. | Capable models |
| **Max** | Standard, followed by long guides: worked examples, how to recover from failures, when to search, how to check the work. About 15,000 tokens in all. | Chosen by hand for a strong model; never automatic |

Every size tells the model to search the web when it is unsure, wherever web search is on.

**Light** also holds the system prompt and tool list together to **16,000 characters**, because local servers often run
with a 4k to 8k window. Over the budget, Atelier trims the skill list, then connector tool descriptions, then long
instruction files. Nine tools are not offered at all (TaskStop, ChangeDirectory, SendMessage, ListSessions, MemoryView,
ChatRead, Time, Usage, ArtifactState), nor computer use's ComputerApps and OpenApp.

### How the automatic choice works

Atelier first decides whether a model is strong enough for the longer prompts. Anthropic and OpenAI models, ChatGPT Plan,
Claude Plan and GitHub Copilot are. A model shared with you keeps what the sharer's Atelier decided. Anything else is only
when its id is one Atelier knows from Anthropic or OpenAI (`gpt-5.5` through a router, say) or matches a known strong family:
`deepseek-` v3, v4, r1, r2, chat or reasoner; `kimi-k2`; `qwen3` 235b, 480b, max or plus (and the coder variants);
`glm-4.5` and later (not Air); `gpt-oss-120b`; `gemini-…-pro`; `grok-3` and later; `mistral-large`; `mistral-medium`;
`mistral-vibe-cli-latest` (the main Mistral Vibe model); `zai-glm-5` (GLM 5.3 on Mistral); `claude-…`. Routed ids such
as `vendor/model` are matched by the part after the last slash.

- A model that isn't on that list gets **Light** while its context window is under 64,000 tokens. That is the usual case
  on Ollama without a memory budget, so `gpt-oss-20b` and mid-size Qwen3 models get Light there.
- A model off the list whose context window is at least 64,000 tokens gets **Standard**. Light exists for small windows,
  and a model with room follows the longer prompt better. Ministral 3 and Codestral on Mistral get Standard this way, and
  so does a local model that a memory budget or an override gives a window that large.
- Budget lines keep **Light** whatever their window: ids with `mini`, `nano`, `micro`, `haiku`, `flash`, `lite`, `small`,
  `tiny`, `air`, `instant`, `fast` or `luna` as a word of their own, when they are off the list. Mistral Small 4 and
  Mistral Vibe Fast are two.
- A model on the list gets **Standard**.
- **Max** is never chosen automatically. In our tests it did not finish more tasks than Standard and was slower, so it
  is yours to switch on for a model where you find it helps.

### Change it for one model

In **Settings › Admin › Models**, open the model's ⋯ menu, choose **Edit overrides…** and set **Prompt size**.
**Automatic** names what Atelier would choose, for example **Automatic (Standard)**. Choose **Light** for a model that
struggles with a longer prompt, **Standard** for a capable local model that was given Light, and **Max** for a strong
model whose work is worth the longer prompt. Back on **Automatic**, the model follows Atelier's choice again. A
conversation that is already running gets the new size with its next message.

Servers older than 0.10.17 know two sizes only. Connected to one, the same place shows **Prompt tier** with **Full**
(Standard) and **Compact** (Light).

The prompts are published verbatim in [Prompts](/prompts/).

## A model's own system prompt

**System prompt** in a model's settings gives that model instructions of its own: a language, a format it handles well,
a quirk to work around (for example `/no_think` for a Qwen model you want fast). It doesn't replace Atelier's prompt; it is
added after it in Chat, Code and sub-agents, next to the administrator's instructions (Admin › Capabilities ›
Instructions), which come first. Like those, it ranks above the person's own instructions, applies to new conversations
and to running ones at their next message, is never cut by the compact budget, and only admins can see it.

## Vision and PDFs

- A model without vision is told "[An image was attached, but this model cannot view images.]" instead of receiving the image.
  If a model can see but Atelier thinks it cannot (common with LM Studio and other servers that report nothing), set **Vision**
  to **Supported**.
- Images are shrunk to what each provider takes (for example 4,096 pixels and 25 MB for Ollama, llama.cpp, Basalt and Radiance, 8,000 pixels
  and 5 MB for Anthropic, 10,000 pixels and 10 MB for Mistral), and the oldest are left out beyond a provider's image count
  (8 a request for Mistral), with a note to the model.
- **PDFs** go to the model as files when it supports them (for example Anthropic and OpenAI models, Mistral models that
  take images). For any other model Atelier extracts the text and puts it in the message, and a file type it cannot read becomes "[Attached
  file *name* (*type*) cannot be read by this model.]"

## Reasoning and effort

Models that reason (the **Reasoning** badge) report how: a set of levels, a thinking budget, or only an on/off switch. What
that means for the effort control:

- Every model offers Low to Max. Where the model's own setting has the level, Atelier uses it; where it does not, the model is
  asked in a short note ("Max: apply the most rigor you can, verify everything").
- A model that can only switch thinking on or off gets a **Thinking** switch in the effort popover, on by default. It
  disappears from Extra upwards, where thinking is always on.
- A model's **Recommended** level starts the control. Claude models have their own; every other model starts at Medium.
- Ultracode is offered in Code, for every model, while the admin allows it.

The warnings at Max and Ultracode are on [Effort](/effort/).

## Temperature

A **Temperature** override applies only where the provider lets Atelier set it. Ollama, llama.cpp, Basalt, Radiance and OpenAI-compatible
servers take it. Anthropic accepts it only on models 4.6 and older and only with thinking off. OpenAI accepts it only for known
models that do not reason. Mistral takes it up to 1.5, its maximum. ChatGPT Plan's backend sets sampling itself, so it is
dropped, and so is **Max output**. Leave it empty unless you have a reason.

## When to override

| Symptom | What to try |
|---|---|
| A local model answers with the tool call written out as text | **Probe tool calling**, or set **Tool calling** to **Prompted**. |
| A vision model "cannot view images" | **Vision: Supported**. |
| Long tasks compact constantly, or "The conversation is too long for this model" | Raise the window where the model is loaded and set **Context length** to match; or lower it if you set it too high. |
| A small model ignores instructions or loops | **Prompt size: Light**; check its context length first. |
| Replies stop mid-sentence | Raise **Max output** (and see whether the server caps it). |
| A model Atelier does not list | **Add model by id**. |

## Where it is stored

Overrides, defaults and aliases live in the settings file's `models` section (`defaults`, `aliases`, `overrides`), shared by
everyone on this installation; your own default model is part of your account's preferences. See
[Settings reference](/reference/settings/) and [Data and files](/data-and-files/).

## The model you used last

The model you pick in a conversation is the model the next new conversation starts with, per kind of conversation (Chat, Code). Turn it off in **Settings › General › Start with the model I used last** to always start with your default model.
