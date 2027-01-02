import { compareVersions } from '@atelier/protocol';
// Clips are recorded from the real apps on throwaway data: apps/cli/scripts/record-clip.ts (see media/README.md).
import cliClip from './media/atelier-cli.mp4';
import cliPoster from './media/atelier-cli.jpg';
import { PanelRight, Repeat, Search, AppWindow, Bell, Blocks, Bug, CircleStop, Lightbulb, ListChecks, Eye, Globe, Bot, Cloud, FileDiff, Film, FolderInput, GitBranch, History, Monitor, Link, Clock, Cpu, FileText, Gauge, Images, Keyboard, KeyRound, ListX, Mic, MessageSquareText, MessagesSquare, MousePointerClick, Network, Plug, RefreshCw, Repeat2, Server, ShieldCheck, Signpost, SlidersHorizontal, SquareTerminal, Timer, Users, Volume2, Wifi, type LucideIcon } from 'lucide-react';

/**
 * A clip or picture that shows a larger feature off: it takes the dialog's full width above the feature's title. Clips are
 * imported assets bundled with the app (no request leaves it), short and silent: a looping .mp4 or .webm (16:10), or a
 * .gif, .webp or .png picture.
 */
export interface HighlightMedia {
  src: string;
  /** What it shows, for screen readers and when it can't load. */
  alt: string;
  /** A clip's first frame: shown before it plays, and instead of playing when the person reduces motion. */
  poster?: string;
}

/** One thing worth a paragraph: what changed for the person using Atelier, in their words. */
export interface Highlight {
  icon: LucideIcon;
  title: string;
  body: string;
  /** A larger feature: shown with its clip, in a segment of its own above the other highlights. */
  media?: HighlightMedia;
}

/** What a release tells people when they first open it. Written by hand, newest first; the CHANGELOG has everything. */
export interface ReleaseNotes {
  version: string;
  /** One or two sentences under the title. */
  intro: string;
  highlights: Highlight[];
  /** Smaller changes, one line each. */
  also: string[];
}

export const RELEASE_NOTES: readonly ReleaseNotes[] = [
  {
    version: '0.12.1',
    intro: 'A security update. Nothing looks or works differently.',
    highlights: [
      {
        icon: ShieldCheck,
        title: 'Security updates',
        body: 'The software Atelier is built on is on versions without known security holes, among them Electron, the server’s web framework and the library that unpacks downloaded skills and plugins. If you run your own server, update it too.',
      },
    ],
    also: [],
  },
  {
    version: '0.12.0',
    intro: 'Widgets made for you, a browser extension that can do much more, and steps that say what they are for. Plus a long list of fixes, many of them for Windows and Linux.',
    highlights: [
      {
        icon: Blocks,
        title: 'Widgets you ask for',
        body: 'Say “make me a widget to track my push-ups” or “the weather in Vienna, now and the next hours”. Atelier makes it in the chat, and you put it on your iPhone’s or iPad’s Home Screen (app version 1.1) or on your Mac’s desktop.',
      },
      {
        icon: ListChecks,
        title: 'Each step says what it is for',
        body: '“Checking how the cart rounds prices” instead of “Running a command”. Steps take one quiet line each, an error the chat got past folds away, and long Code sessions tell you now and then how it goes.',
      },
      {
        icon: MousePointerClick,
        title: 'Your browser, with a cursor',
        body: 'Atelier for Chrome and Firefox shows where it is at work, uploads and downloads files, drags, swipes and works in embedded pages. Tabs it only looked something up in close by themselves. Needs version 0.6.0 of the extension.',
      },
      {
        icon: Mic,
        title: 'Change what you dictate while you dictate',
        body: 'Click into the text and fix a word, also a grey one you just said. Speak on and everything there stays as you left it.',
      },
      {
        icon: ShieldCheck,
        title: 'Auto mode asks less, and says why',
        body: 'Ordinary commands are no longer blocked as “repeated”, and a question or a blocked step always gives its reason.',
      },
      {
        icon: Monitor,
        title: 'Better on Windows and Linux',
        body: 'The taskbar stays while the quick question is open, folders with spaces open in your editor, spelling is checked in every language you use, and the browser extension connects whatever your user name is.',
      },
    ],
    also: [
      'What you wrote is never lost: when a message can’t be sent, it comes back into its chat, and after a lost connection it is sent by itself.',
      'Cut, copy, paste and spelling suggestions on a right-click in the desktop app, whose window opens where you left it.',
      'The web app opens over plain http again, and large files upload on slow connections.',
      'Long tasks with Claude no longer stop with “Invalid signature in thinking block”.',
      'Costs for the newest Claude, GPT and Mistral models, also for what you already used.',
      'A chat that an error stopped has a pulsing red dot until you open it.',
      'Models whose server takes no tools work.',
      'The New line goes once you have looked at a chat.',
    ],
  },
  {
    version: '0.11.1',
    intro: 'Mostly fixes, first of all for the quick question. Also new: cards that show where a link leads, and two more engines for your own models.',
    highlights: [
      {
        icon: MessageSquareText,
        title: 'The quick question works from the start',
        body: 'In 0.11.0 its keys, ⌥⇧Space (Alt+Shift+Space on Windows and Linux), did nothing until you changed them in Settings. They now work right away. The box around the bar is gone, you can use the bar with the mouse, and you can drag it anywhere.',
      },
      {
        icon: Link,
        title: 'See where a link leads',
        body: 'Point at a link to GitHub, YouTube, Wikipedia, npm, PyPI, Hugging Face, Stack Overflow, arXiv, Hacker News, Steam or the App Store, and a card tells you what is there.',
      },
      {
        icon: Cpu,
        title: 'Basalt and Radiance as providers',
        body: 'Two engines for running large models on your own graphics cards: Basalt for NVIDIA, Radiance for AMD. Add them in Settings › Admin › Providers, or let Atelier find them.',
      },
    ],
    also: [
      'Product comparisons no longer overlap when a shop has a long name, and more models show what to buy as a comparison.',
      'Dictation goes on with Atelier’s own speech model, if it is downloaded, when the chosen service is down.',
      'While a chat works, one steady line says what it is doing.',
      'An artifact from a newer Atelier server shows its source instead of crashing the window.',
      'Move to a folder… under a reply no longer leaves a menu open that blocks the window.',
      'Answers to “how does this work?” are shorter beside a visual.',
    ],
  },
  {
    version: '0.11.0',
    intro: 'Atelier does things later by itself, shows things instead of describing them, and follows you between devices.',
    highlights: [
      {
        icon: Clock,
        title: 'Reminders, tasks and watches',
        body: 'Say “remind me at 6”, “every morning at 7, sum up the AI news” or “tell me when this is below 80 €”. The reply shows what was scheduled and when it runs next, and Scheduled in the sidebar lists everything. Results come as a chat of their own; a watch stays quiet until there is something to tell.',
      },
      {
        icon: Images,
        title: 'Replies that show things',
        body: 'When a card says it better than text, you get one: photos, products side by side with price and shop, places on a map, a trip by days, a recipe to cook along with, a quiz, the weather or a timer. When looks decide, you choose by clicking a picture.',
      },
      {
        icon: MessageSquareText,
        title: 'A quick question from anywhere',
        body: 'In the desktop app, ⌥⇧Space (Alt+Shift+Space on Windows and Linux) opens a slim bar over whatever you are doing. Drag anywhere on the screen to attach a picture of that part (on Linux with X11).',
      },
      {
        icon: History,
        title: 'Pick up where you left off',
        body: 'A chat opens where you last read, with a New line above what came since, also in the middle of a reply that is still at work. A message you started typing on one device waits for you on the others.',
      },
      {
        icon: SquareTerminal,
        title: 'A terminal you share',
        body: 'For a command that needs you, such as sudo, the assistant runs it in a terminal you can see and stops at the password prompt. You type the password, which it never sees, and it carries on when the command ends. In Code it can also read the terminal and browser pages you have open.',
      },
      {
        icon: MessagesSquare,
        title: 'Calmer, clearer chats',
        body: 'Answers lead with the verdict and stay short, sources are small chips you can open, and a run of steps is one line. Files and PDFs a reply made open beside the chat, and models that can’t read PDFs now see their pages as pictures.',
      },
    ],
    also: [
      'Status dots mean the same everywhere: yellow needs you, blue is finished, pulsing grey is working. The Chat and Code tabs show each other’s, and the app’s icon counts the chats that wait for you.',
      'Find in this chat, saved prompts, a shortcut to the next chat that needs you, and Remind me, which puts a chat away until later.',
      'Auto mode goes by what you approved: a short “yes”, an answer on a card or an approved plan is no longer asked about again.',
      'A session that was working when Atelier closed carries on by itself afterwards.',
      'Moving a session to another folder can take its files along.',
      'Chats always work in Auto mode; only Code has a mode picker.',
      'Web search has many more engines to fall back on when the usual ones don’t answer. The privacy page lists them all.',
      'Browser tabs are named after the open chat.',
      'Search also finds Code sessions, artifacts and projects.',
      'A provider that can’t be reached leaves the model pickers, and comes back by itself.',
      'A sent message shows at once, and scrolling stays steady while a reply is written.',
    ],
  },
  {
    version: '0.10.18',
    intro: 'A fix release: two commands that only worked in Code now work in chats.',
    highlights: [
      {
        icon: Repeat,
        title: '/loop and /goal work in chats',
        body: 'Neither command is new, but in a chat their text was sent to the model as a message. /loop now works in any chat that isn’t temporary, and /goal in a chat that works in a folder, as they already did in Code.',
      },
    ],
    also: [
      'Terminal app: /bug now sends a report to the developer; /diagnostics copies the versions and where the logs are.',
      'In Auto mode, reading the terminal app’s own folder from another folder is reviewed like other credentials.',
    ],
  },
  {
    version: '0.10.17',
    intro: 'Models look details up instead of guessing them, and each model gets instructions in the size that suits it.',
    highlights: [
      {
        icon: Search,
        title: 'Looks it up instead of guessing',
        body: 'Asked about a product’s specs, price or version, a model now searches before it answers, also when the detail is only part of a comparison or a plan. A name it doesn’t know is searched, never declared not to exist. This helps small local models most.',
      },
      {
        icon: Gauge,
        title: 'Three prompt sizes',
        body: 'Atelier writes its instructions as Light, Standard or Max and picks Light or Standard per model. A local model with a large context window now gets Standard. Max, the long form, is yours to switch on per model in Settings › Admin › Models › Edit overrides.',
      },
    ],
    also: [
      'Qwen 4 35B A3B is no longer marked too large for a 32 GB memory budget. Run Calculate context for it once after updating.',
    ],
  },
  {
    version: '0.10.16',
    intro: 'Atelier in your browser’s side panel, and your browser as a device of your server.',
    highlights: [
      {
        icon: PanelRight,
        title: 'Atelier next to the page',
        body: 'Atelier for Chrome and Firefox open Atelier in the browser’s side panel: the app’s own chat, with files, the permission mode, the model and dictation, kept simple there. Each tab keeps its own chat, and sending from the panel lets the chat read and act in that tab. The tab goes in an orange Atelier group that takes the chat’s name; closed without a message, the group goes again.',
      },
      {
        icon: Globe,
        title: 'Your browser, from any device',
        body: 'Sign the extension in to your Atelier server in its settings, no desktop app needed on that computer. Your chats from your phone or another computer can then do web tasks in that browser, in tabs of their own. The toolbar button shows when one does, and Stop ends it.',
      },
    ],
    also: [
      'With both the desktop app and a server, ⋯ in the side panel chooses where the panel chats.',
      'On a server, a desktop window’s messages say which computer they came from, so computer use picks that computer first.',
      'A desktop app too old for the side panel now says to update it, instead of showing no models.',
      'ChatGPT Chat is discontinued: since ChatGPT merged chat and work there is no free chat usage for it to run on. Use ChatGPT Plan to chat with your ChatGPT subscription.',
    ],
  },
  {
    version: '0.10.15',
    intro: 'Your Claude plan as a provider, tasks that get finished, and a round of fixes.',
    highlights: [
      {
        icon: ListChecks,
        title: 'Tasks get finished',
        body: 'A chat that works with tools sees the whole request through instead of stopping at "I did part of it". When a turn ends short of what it could still do itself, it is checked and goes on. In the browser it clicks through predictable steps in one go and checks afterwards, so a list of 17 items takes seconds per item instead of a re-read after every click.',
      },
      {
        icon: KeyRound,
        title: 'Claude Plan',
        body: 'Add provider › Claude Plan uses the models of your Claude subscription. Atelier downloads Claude Code, Anthropic’s own program, and runs it in the background; you sign in on Anthropic’s page and your plan’s limits apply. Atelier’s tools, permission cards and sub-agents work as with any model. On a server each person signs in to their own plan under Settings › Your models.',
      },
      {
        icon: Users,
        title: 'Share a provider',
        body: 'Let someone use one of your hosted providers from their own Atelier: ⋯ › Share… makes a code that works once, for five minutes. Your key never leaves your Atelier; you choose the models, how long and a token, spend or plan-usage limit, see what they used, and can end it at once. ChatGPT Plan, Copilot and Mistral Vibe can be shared too, after a warning about their terms.',
      },
      {
        icon: ListChecks,
        title: '/goal',
        body: 'Write /goal and what must be true, for example "/goal the tests pass". The session keeps working until the conversation shows it is reached, instead of stopping to say what is left. "Working until: …" shows above the message box; /goal clear ends it.',
      },
      {
        icon: MousePointerClick,
        title: 'Artifacts know what you picked',
        body: 'A page with options, a ranking or a form now tells the assistant what you set in it as you go. Pick, then just write "go": no Save button.',
      },
      {
        icon: Timer,
        title: 'Long tasks keep going',
        body: 'A turn is no longer stopped with an error for being summarized eight times. It is summarized as often as it needs, and stops only when summaries stop making room.',
      },
    ],
    also: [
      'Windows: a hidden sidebar can be opened again with the mouse.',
      'Windows: Keep computer awake also holds on PCs with Modern Standby.',
      'iPhone and iPad: computer use can be allowed from the app, not only declined.',
      'After a few summaries the assistant is told it may keep its own notes in a file.',
      'A failed browser step says how to go on (load again, a new tab, the rest first) instead of ending the task.',
      'Atelier for Chrome 0.3.1: clicks keep working after the tab was idle for a while.',
    ],
  },
  {
    version: '0.10.14',
    intro: 'Automatic server updates work on every Docker setup.',
    highlights: [
      {
        icon: RefreshCw,
        title: 'Servers that stopped updating themselves',
        body: 'On Docker 29 and other hosts with the containerd image store, a server could download a new version and then stop, with "This server was built from source" on the Server page. That is fixed. Such a server needs one update by hand (docker compose pull && docker compose up -d in the folder with compose.yaml), then it updates itself again.',
      },
    ],
    also: [],
  },
  {
    version: '0.10.13',
    intro: 'Servers keep themselves up to date.',
    highlights: [
      {
        icon: RefreshCw,
        title: 'Servers update themselves by default',
        body: "Update automatically in Settings › Admin › Server is now on unless an admin turns it off. The server downloads a new version as soon as it is out and installs it when nobody is in the middle of a reply. Admins no longer see the sidebar notice about an older server while it is on. A server whose admin switched it off keeps it off.",
      },
    ],
    also: [],
  },
  {
    version: '0.10.12',
    intro: 'Give a model instructions of its own, and menus on Windows that open where you can click them.',
    highlights: [
      {
        icon: FileText,
        title: 'A system prompt for each model',
        body: "Admins can give any model its own system prompt in Admin › Models › the model's settings. It is added after Atelier's own prompt, never in place of it, in Chat, Code and sub-agents, so you can tell one model to answer in a certain language or work around a quirk. Only admins can see it.",
      },
      {
        icon: AppWindow,
        title: 'Menus stay clear of the title bar',
        body: 'On Windows and Linux, a dropdown such as the model picker could open into the strip at the top of the window, under the window buttons, where it could not be clicked. Menus now keep clear of it.',
      },
    ],
    also: ['Profile › Get the apps › All the ways to use Atelier opens the new apps page on the website.'],
  },
  {
    version: '0.10.11',
    intro: 'The agents work more like a strong coding agent: they find causes, check their work where you use it, and finish what you asked.',
    highlights: [
      {
        icon: ListChecks,
        title: 'Agents that check their work where you use it',
        body: 'The Code agent now finds the cause of a bug before changing code, and gathers evidence instead of trying one guess after another. It checks a change in the real app, page or device rather than calling it done because tests passed, and confirms a deploy really serves the new version. It takes every part of a message as its own item, checks what it can do itself before asking you, and keeps its reports short: your steps first, with the exact commands.',
      },
      {
        icon: Cpu,
        title: 'Faster with the ChatGPT Plan',
        body: 'GPT models through your ChatGPT Plan now read and search several things in one step, as they do in Codex, instead of one round trip per call.',
      },
    ],
    also: [
      'Sub-agents check their own changes and report briefly, and Chat working on your files asks fewer questions and prefers commands and connectors over taking your screen.',
      'A reply follows your report format only where it fits: a short question gets a short answer.',
    ],
  },
  {
    version: '0.10.10',
    intro: 'Decide stays where it is.',
    highlights: [
      {
        icon: Signpost,
        title: 'Decide is always there when you have a decision model',
        body: 'More › Decide in the sidebar and Decide in the command palette sometimes vanished and came back when you opened the decision model settings. A provider that was busy for a moment, such as an Ollama loading a model, made Atelier briefly think there was no decision model. Now the models it found stay until it knows better, and the entry is simply called Decide.',
      },
    ],
    also: [],
  },
  {
    version: '0.10.9',
    intro: 'Decision models from LM Studio, and from any provider you have.',
    highlights: [
      {
        icon: Signpost,
        title: 'LM Studio’s decision models, and any provider’s',
        body: 'Atelier now finds the decision models of an LM Studio you added as a provider, and loads one that isn’t loaded. In Settings › Admin › Decision models, A model of a provider… lets you name a decision model of any provider you have, try it, and use it. A server without decision models now says so plainly, such as an older LM Studio, which needs updating.',
      },
    ],
    also: ['LM Studio’s decision models no longer show up among its chat models.'],
  },
  {
    version: '0.10.8',
    intro: 'Decision models: models that pick instead of write, in about a tenth of a second, on your own GPU or from TypeSafe Jev, OpenAI and OpenRouter. Auto mode, the assistant and you can all use one.',
    highlights: [
      {
        icon: Signpost,
        title: 'Decision models',
        body: 'A decision model reads a text and answers yes or no, one of a few options, or a level on a scale, with how likely each answer is, in about a tenth of a second. Pull nimble or tev1 into Ollama 0.35 or later and Atelier finds it by itself; TypeSafe Jev, OpenAI’s Decisions API and OpenRouter work too. Settings › Admin › Decision models picks the one to use and what it is used for.',
      },
      {
        icon: ShieldCheck,
        title: 'Auto mode checks in a tenth of a second',
        body: 'With a decision model, Auto mode can look at an action before its reviewer. At first it only compares the two, and Settings shows how often they agreed and anything it would have let through that the reviewer stopped. Switch it to Approve what it is sure of, and actions that are plainly what you asked for run at once instead of waiting seconds for the reviewer; everything else is reviewed as before.',
      },
      {
        icon: ListChecks,
        title: 'Sort hundreds of things at once',
        body: 'The assistant has a Decide tool: it hands the decision model up to 200 texts, such as issues, emails or search results, and gets back the likeliest answers to its questions for each, so it reads only the ones that matter.',
      },
      {
        icon: SquareTerminal,
        title: 'Ask it yourself',
        body: 'More › Decide opens a window where you paste a text, ask your questions and see each answer’s probability. In the terminal, atelier decide does the same for scripts, a line at a time if you like.',
      },
    ],
    also: [
      'Atelier decides a few small things with the decision model instead of by keywords: whether a reply asks you something, which web search fits, and whether a conversation has anything worth remembering.',
      'The terminal app ends with an error code when a command fails, as its documentation always said.',
    ],
  },
  {
    version: '0.10.7',
    intro: 'Co-op on Atelier servers with far fewer approvals, Atelier for Firefox, notifications for every conversation (on Windows too), a Stop that always stops, Roblox Studio and any other program as a connector, and an Auto mode that points to the gentler way.',
    highlights: [
      {
        icon: Users,
        title: 'Co-op from your server, with far fewer approvals',
        body: 'Signed in to an Atelier server, in a browser, the desktop app or on your iPhone, you can now join someone’s session from their invite link (More › Join a co-op session…), and invite people who aren’t on your server with Copy invite link, next to your teammates. Guests’ actions no longer each need your OK: Auto mode checks them for you and asks only when it isn’t sure, or for anything outside the folder. Knocks and questions now reach you wherever you are in the app.',
      },
      {
        icon: Bell,
        title: 'Know when it’s done or needs you',
        body: 'While you are in another window, a notification says when a Code session, a task or a chat finishes its reply, fails, or waits for your answer or a permission, and clicking it opens the conversation. Before, only tasks did, and on Windows the notifications never showed. Both switches are in Settings › General and on by default.',
      },
      {
        icon: CircleStop,
        title: 'Stop always stops',
        body: 'A reply that waited on something that didn’t hear the stop, such as a folder on a computer whose connection hung, kept going after Stop, Esc or switching chats. Now a reply that hasn’t ended three seconds after Stop is stopped anyway, and you can send your next message at once.',
      },
      {
        icon: Plug,
        title: 'Roblox Studio and other programs as connectors',
        body: 'Connectors that run as a program on your computer (an MCP server that talks over its input and output, like Roblox Studio’s) can now be added from the desktop app, also when it is signed in to a server: the program runs on your computer, never on the server. Roblox Studio is in the catalog: turn on Enable Studio as MCP server in Studio’s Assistant settings, keep Studio open, and add it.',
      },
      {
        icon: ShieldCheck,
        title: 'Auto mode points to the gentler way',
        body: 'Auto mode now also catches actions that are needlessly intrusive, not only risky ones. When the assistant would take a screenshot of your whole screen or take over the mouse to check an app it builds, it is pointed to a plainer way, such as capturing just that app’s window or running its tests, and keeps working. If it still needs to do it its way, you are asked.',
      },
      {
        icon: Globe,
        title: 'Atelier for Firefox',
        body: 'The browser extension comes to Firefox too, and this version of the app is ready for it: once Mozilla has reviewed the new add-on, add Atelier for Firefox from Firefox Add-ons (Settings › Computer use links to it), and the assistant works in web pages there, in tabs of its own grouped by chat, with the same glow and label. With Chrome and Firefox both connected, it works in the one you used last. In Firefox, clicks and typing happen inside the page, which a few sites that need real input ignore; the assistant tells you when that happens.',
      },
      {
        icon: Eye,
        title: 'Watch it work in the page',
        body: 'With Atelier for Chrome 0.2.1, the tab the assistant works in glows orange at its edges, and a label at the bottom left says what it is doing right now, like “Reading page…” or “Thinking…”. When the reply is done it says Done and fades, and if it waits for your answer the page says so. Clicks go through, and its own screenshots leave it out. Chrome installs 0.2.1 from the Web Store by itself once the store has approved it.',
      },
      {
        icon: AppWindow,
        title: 'Tabs stay open, grouped by chat',
        body: 'The pages it opened no longer close when the reply ends. They stay in an orange tab group named after the chat (with Atelier for Chrome 0.2.1; before, in one Atelier group), for you to look at and for your next message to go on in. A chat keeps at most ten, it closes the ones it no longer needs, and a chat’s tabs close when you archive or delete it.',
      },
      {
        icon: ListChecks,
        title: 'Long tasks keep their goal',
        body: 'When a long conversation is summarized to fit the model’s window, the summary now ends with a handoff: the goal, the decisions already made, the limits you set and what still waits for your OK. Each later summary keeps it as it is, so these no longer fade on a small model that summarizes often.',
      },
    ],
    also: [
      'When it looks something up in the browser, it reads several results, follows links that lead closer and answers with what it found, linked to its sources.',
      'Switching the update channel back to Stable drops a beta that was already downloaded, so it is no longer installed when Atelier quits.',
      'The media kit at media.atelierhq.dev has the logos, app icons, banners, screenshots and colours, linked from the website’s footer.',
      'A server can follow the beta channel: Settings › Admin › Server › Update channel. Check now says what it found, and the server’s updater now updates itself with the rest; to get that updater, run docker compose pull updater && docker compose up -d updater once on the server’s host.',
      'Add price finds a model as you type its name, and the focus ring around a field is sharp instead of a soft glow.',
      'In co-op, a guest who answers with their own model from the ChatGPT Plan (or any other provider) is answered again instead of failing, and leaving a session keeps the copy the Leave dialog promises.',
    ],
  },
  {
    version: '0.10.6',
    intro: 'A server can now update itself: it downloads a new version as soon as it is out and installs it the moment nothing is running.',
    highlights: [
      {
        icon: Server,
        title: 'Update automatically',
        body: 'In Settings › Admin › Server an admin can turn on Update automatically (it is off until you do). The server looks for a new version every minute, downloads it in the background, and installs it as soon as no reply is being written and no sub-agent or background command is running, so nobody is cut off. The page says what it is doing and what it waits for. A server whose updater is older than this version needs it pulled once: docker compose pull updater && docker compose up -d updater.',
      },
      {
        icon: RefreshCw,
        title: 'A calm message while it installs',
        body: 'The few seconds of the restart no longer look like an error. A message sent then is not taken, the app says “Atelier is installing an update right now. Try again in a few seconds.” and your text goes back into the box, and open pages say the update is installing and reconnect by themselves.',
      },
    ],
    also: ['Update server is now Update now, and it no longer asks “Update the server to Atelier x?” first.'],
  },
  {
    version: '0.10.5',
    intro: 'Mistral and other cloud models recover from busy servers, empty replies and a picture they can’t open, and the memory budget for local models sizes more of them.',
    highlights: [
      {
        icon: RefreshCw,
        title: 'Busy servers and empty replies are tried again at once',
        body: 'When a model server answers “busy” or “rate limit exceeded”, Atelier now tries again after half a second, then a little longer each time, and waits as long as the server asks if it says so; it used to wait five seconds first, which looked like a failure. A reply with no text and no tool call, which Mistral’s models sometimes send after a tool result, is asked for again twice, and if it stays empty the message now says so instead of showing nothing.',
      },
      {
        icon: Images,
        title: 'One picture Mistral can’t open no longer ends the conversation',
        body: 'A picture a script wrote badly (a PNG with broken data, say) and then looked at made Mistral refuse every later message of that conversation, because the picture stayed in it. Atelier now sees which picture Mistral refused, sends it as a note instead and asks again, and the error never carries the picture’s data.',
      },
      {
        icon: Gauge,
        title: 'Calculate all now calculates all',
        body: 'On an Ollama server with a memory budget, Gemma 4, LFM2 and Nemotron models stayed at “Not calculated” however often you pressed Calculate all. Atelier now reads what these architectures need and sizes them too. When a model still has no number, the label under its context says why (it doesn’t fit the budget, its architecture isn’t supported, the server didn’t say how large it is), and Calculate all ends with how many models it calculated instead of saying it worked.',
      },
      {
        icon: Gauge,
        title: 'Calculate context for one model',
        body: 'A model’s ⋯ menu in Settings › Admin › Models has Calculate context: it reads that model from its server again, applies the memory budget and tells you what came out.',
      },
    ],
    also: ['The Context column in Settings › Admin › Models is wider so the new labels fit.'],
  },
  {
    version: '0.10.4',
    intro: 'Atelier for Chrome is in the Chrome Web Store, and it now works for chats on your server too.',
    highlights: [
      {
        icon: Globe,
        title: 'Atelier for Chrome works from your server',
        body: 'If this app is connected to an Atelier server, its chats can now use the extension in your browser: the desktop app lends it to the server the way it lends computer use. Before, only chats on this computer’s own backend could, and the assistant fell back to driving the Chrome app. Update the server to 0.10.4 to get it, and keep Computer use on in this app.',
      },
      {
        icon: ShieldCheck,
        title: 'No question for each step in Chrome',
        body: 'The extension works only in tabs of its own, so Atelier no longer asks before each page or click, in any permission mode. It still asks you in the chat before anything sensitive: accepting terms, sending something, paying. It never types passwords.',
      },
    ],
    also: [
      'Settings › Computer use › Atelier for Chrome links to the Chrome Web Store, and explains Chrome’s “not trusted by Enhanced Safe Browsing” note for a new publisher.',
    ],
  },
  {
    version: '0.10.3',
    intro: 'Pairing a phone is easier to find and says when it worked, and a temporary chat on your phone now survives a trip to another app.',
    highlights: [
      {
        icon: Link,
        title: 'Pair mobile app, at the top of Account',
        body: 'The QR code is now an icon next to Profile in Settings › Account. When your phone has scanned it, the window tells you which phone signed in, for example “Philipp’s iPhone is logged in!” with its model and the app’s version under it. The code is black on white in every theme.',
      },
      {
        icon: ShieldCheck,
        title: 'Temporary chats stay while the phone app is away',
        body: 'The Atelier app for iPhone and iPad no longer loses an open temporary chat when you switch to another app for a while. It ends when you leave or delete it, when iOS closes the app to free memory, or when the server restarts.',
      },
    ],
    also: [
      'The phone’s QR scanner has a lens choice on phones with several cameras, a flashlight button and a haptic confirmation.',
      'Models on your phone can be paused while they download, and carry on by themselves after a lost connection.',
    ],
  },
  {
    version: '0.10.2',
    intro: 'Your phone gets more of Atelier, and can think for itself.',
    highlights: [
      {
        icon: Link,
        title: 'Sign in your phone with a QR code',
        body: 'In Settings › Account, choose Sign in your phone and scan the code with the Atelier app: no address or password to type. The code works once, for five minutes.',
      },
      {
        icon: Cpu,
        title: 'Models that run on your phone',
        body: 'The Atelier app for iPhone and iPad can download small models and run them on the phone itself. Pick one in a conversation, start a new one on it or take over one you began elsewhere. The conversation stays on your server, and a phone’s models are only offered to that phone.',
      },
      {
        icon: ShieldCheck,
        title: 'Keep a temporary chat',
        body: 'In the phone app, the menu of a temporary chat starts with Delete chat now and Keep chat, which turns it into an ordinary conversation.',
      },
    ],
    also: ['You can choose what the circle beside the message box shows, and Permanent goal mode is off until you turn it on in Settings › Code.'],
  },
  {
    version: '0.10.1',
    intro: 'Dictation stops when you say so.',
    highlights: [
      {
        icon: Mic,
        title: 'Stop is instant',
        body: 'Clicking the microphone again ends a dictation at once, also right after you started it. A second click stops waiting for the last words, and Esc drops it wherever you are.',
      },
      {
        icon: MousePointerClick,
        title: 'Right-click for its settings',
        body: 'The microphone sits at the right end of the box. Right-click it for the microphone, the language and Hold to record.',
      },
    ],
    also: [],
  },
  {
    version: '0.10.0',
    intro: 'Speak instead of typing, with nothing to set up.',
    highlights: [
      {
        icon: Mic,
        title: 'Dictation in the message box',
        body: 'Click the microphone and speak: your words appear where the cursor was as you say them, and a waveform follows your voice. Click again to keep them, Enter to send, Esc to drop them. Hold the button, or ⇧⌘Space, to record until you let go.',
      },
      {
        icon: ShieldCheck,
        title: 'On your computer or your server',
        body: 'On a Mac, the Mac’s own speech recognition hears you, and nothing leaves it. Elsewhere Atelier’s own speech model runs on your server or your computer, downloaded once the first time you dictate.',
      },
      {
        icon: SlidersHorizontal,
        title: 'Your microphone and language',
        body: 'Right-click the microphone for which microphone to use, the language you speak (or Auto) and Hold to record. The same settings are in Settings › General › Dictation.',
      },
    ],
    also: [
      'Admins can use a provider’s speech-to-text instead (Mistral Voxtral Realtime, OpenAI, Groq, ElevenLabs, Deepgram, a local Whisper server), or turn dictation off.',
      'On a Mac, macOS asks once whether Atelier may use the microphone.',
    ],
  },
  {
    version: '0.9.3',
    intro: 'Answer computer use cards from wherever you are.',
    highlights: [
      {
        icon: Monitor,
        title: 'Allow it from the device you write from',
        body: 'With Remote Control, the cards of a session on your other computer (which apps it may use, taking over the mouse and keyboard) are answered on the device you write from. That computer’s desktop app allows what you pick, and only what the card offered.',
      },
    ],
    also: ['Always allow works from there too: the apps are remembered on that computer.'],
  },
  {
    version: '0.9.2',
    intro: 'Remote Control works on the computer you control.',
    highlights: [
      {
        icon: Monitor,
        title: 'Everything runs where the folder is',
        body: 'A session in a folder on another of your computers now uses that computer for computer use too, wherever you write from. Its computer use cards are allowed in the desktop app on that computer.',
      },
      {
        icon: SlidersHorizontal,
        title: 'Each screen keeps its picks',
        body: 'Picking a model or switching thinking on one device no longer changes a new-session screen open on another.',
      },
    ],
    also: [
      'Switching Normal, Thinking and Verbose keeps your place in a Code session.',
      'Messages between agents are steps of the work around them.',
      'A connector whose server starts later connects without pressing Test.',
      'localhost added in the desktop app on a server means your computer.',
    ],
  },
  {
    version: '0.9.1',
    intro: 'Reporting a problem is one click away.',
    highlights: [
      {
        icon: Bug,
        title: 'The bug button next to your name',
        body: 'It opens a report with a picture of the window and, in a conversation, that conversation attached. The menu under your name now has Usage, Keyboard shortcuts, Appearance, help and feedback, What’s new, the apps and more.',
      },
      {
        icon: Lightbulb,
        title: 'Help & feedback in Settings',
        body: 'Report an issue, request a feature, open the documentation or copy diagnostics from one page.',
      },
    ],
    also: ['An issue always carries diagnostics.', 'Attached pictures open full size.', 'Conversations are picked from a short list that fits the window, with chats and Code sessions marked.'],
  },
  {
    version: '0.9.0',
    intro: 'Tell the developer about a problem or an idea, right from Atelier.',
    highlights: [
      {
        icon: Bug,
        title: 'Report an issue with F1',
        body: 'Press F1 when something goes wrong: the report opens with a picture of the window as it was. Say what happened in a sentence or two; diagnostics (versions, your computer’s hardware, settings and model servers, never keys or passwords) go with it, and you can add a conversation and more pictures. You see everything before it is sent.',
      },
      {
        icon: Lightbulb,
        title: 'Request a feature',
        body: 'Help › Request a Feature…, More in the sidebar, or /feature in the terminal: ideas land in their own list on the developer’s side, without diagnostics unless you add them.',
      },
    ],
    also: ['Help menu in the desktop app, with the documentation.', 'An admin can turn reports off in Settings › Privacy.'],
  },
  {
    version: '0.8.2',
    intro: 'A task isn’t left half done.',
    highlights: [
      {
        icon: ListChecks,
        title: 'It keeps going until its list is done',
        body: 'When the assistant ended its turn with items still open on its task list and nothing to ask you, it now goes back to work on them, a few times at most and only while it makes progress, instead of stopping to report.',
      },
    ],
    also: [],
  },
  {
    version: '0.8.1',
    intro: 'Long tasks see it through, and computer use stays out of your way.',
    highlights: [
      {
        icon: ListChecks,
        title: 'Plan mode, answered for you',
        body: 'Plan mode has a side menu now: Manual, as before, or Auto, where the reviewer answers what it would ask. Reading anywhere and commands that change nothing go ahead; nothing changes until you approve the plan. While the plan is written it says so and shows it coming in.',
      },
      {
        icon: Repeat2,
        title: 'Long tasks don’t stop halfway',
        body: 'The assistant no longer ends its turn at the edge of the folder, tests what it builds through logs and consoles before the screen, sets up test servers and profiles itself, and asks you right away when something it needs is blocked. Sub-agents and official tool downloads are no longer blocked by Auto mode.',
      },
      {
        icon: Monitor,
        title: 'Computer use on more than one monitor',
        body: 'While it has the mouse and keyboard, Atelier moves to a monitor it isn’t working on and comes back afterwards, and nothing on your other monitors is minimized. A question always brings Atelier forward, and Steam games are found on Windows.',
      },
    ],
    also: ['Answers and revisions grow as you type.', 'A card’s buttons stay on one line.', 'Buttons over text are never see-through.'],
  },
  {
    version: '0.8.0',
    intro: 'Chat and Cowork are one conversation now.',
    highlights: [
      {
        icon: MessagesSquare,
        title: 'One chat for questions and tasks',
        body: 'Ask a quick question and get a quick answer. Ask for real work (a document, a spreadsheet, sorting files, running code) and the same chat does it with files and commands, in its own sandbox or in a folder you add with + › Add folder. Its progress and files appear beside it, and the permission chip in the message box says how much it may do without asking. Your Cowork tasks are among your chats.',
      },
      {
        icon: MousePointerClick,
        title: 'Computer use is easier to find',
        body: 'It has its own page in Settings now, right under General, and chats can use your computer the way Cowork could.',
      },
    ],
    also: ['A permission card names a file by its path in the chat’s folder.'],
  },
  {
    version: '0.7.5',
    intro: 'Computer use works when your desktop app is signed in to a server.',
    highlights: [
      {
        icon: Monitor,
        title: 'Computer use on a server',
        body: 'Signed in to a server, the assistant now gets computer use on the computer you write from: turn it on in Settings › System there and allow apps on its cards. The server needs Update server for this.',
      },
    ],
    also: [],
  },
  {
    version: '0.7.4',
    intro: 'A first look at Chat and Cowork in one conversation, for admins to try.',
    highlights: [
      {
        icon: MessagesSquare,
        title: 'Chat and Cowork in one (preview)',
        body: 'Turned on in Settings › Admin › Capabilities, a chat answers quick questions as before and works as a Cowork task when a request needs files, commands or your computer: in its own sandbox, or in a folder from + › Add folder. Its progress and files appear beside it once there are some, and a permission chip sits in the message box. Old Cowork tasks open as chats. It is off unless an admin turns it on.',
      },
    ],
    also: ['Files from a session without a folder no longer show the made-up folder’s name.'],
  },
  {
    version: '0.7.3',
    intro: 'Long tasks in a folder your desktop lends a server finish, even when the connection blinks.',
    highlights: [
      {
        icon: RefreshCw,
        title: 'Tasks survive a dropped runner',
        body: 'When the connection to the computer that lends a folder blinked, every later step of a task failed with “Runner is not running”. Each step now reaches the folder again, waiting a few seconds for the computer to come back.',
      },
    ],
    also: ['The terminal app tells the desktop app shared on your network apart from a server, and says how to work on this computer instead.'],
  },
  {
    version: '0.7.2',
    intro: 'The terminal app signs in, sets up and keeps its keys reliably, and updates itself.',
    highlights: [
      {
        icon: KeyRound,
        title: 'The terminal app on Windows keeps its sign-in and keys',
        body: 'Windows’ store wrote each secret and deleted it again at once, so setup asked to sign in again and again, and saved API keys stopped working after a while. It keeps them now, and a key that was already lost says to enter it again with /provider.',
      },
      {
        icon: SquareTerminal,
        title: 'Setup that works',
        body: 'Correct passwords sign in (retries no longer add to the old one, fast typing and AltGr keys all count), an account your admin made asks for its own password, and nothing waits for ever: a server that doesn’t answer, a background service that can’t start, each says why.',
      },
      {
        icon: RefreshCw,
        title: 'Updates by itself, /provider and /update',
        body: 'The terminal app downloads a newer version in the background and starts it next time, as the desktop app does. /update gets it at once, and /provider adds a model provider or a key again without going through setup.',
      },
    ],
    also: [
      'Co-op guests can pick one of their own models, and “… is typing” sits right above the message box.',
      'Empty thinking steps, and ones that are only a heading, no longer fill the list.',
    ],
  },
  {
    version: '0.7.1',
    intro: 'Web pages the assistant makes open as they are, and the terminal app lets you click to see more.',
    highlights: [
      {
        icon: Globe,
        title: 'Sites open as they are',
        body: 'In Code, the assistant opens a site it made, with its own stylesheets, scripts and images, or a dev server it started, in the Browser pane, as a browser shows it. It no longer squeezes a site into one file, and after a change the page reloads in its tab.',
      },
      {
        icon: SquareTerminal,
        title: 'Click to open in the terminal app',
        body: 'In the fullscreen view, a click on a step shows all of it: the whole diff, a new file, all of a command’s output. A click on “Thought” shows the thinking. In the terminal app the assistant no longer talks about a pane it can’t show you.',
      },
      {
        icon: Server,
        title: 'Server updates with a real progress bar',
        body: 'Update server shows how much of the new version is down, as a bar and in megabytes, then the restart. The server’s updater needs pulling once on its host to show it.',
      },
    ],
    also: [
      'What’s new no longer comes back after “Got it” when the app is connected to an older server.',
      'A page in a pane that scrolls itself by script can no longer push the whole app up inside its window.',
    ],
  },
  {
    version: '0.7.0',
    intro: 'Atelier works in your browser and your apps in the background, about twice as fast, and shows you what it sees.',
    highlights: [
      {
        icon: Globe,
        title: 'Atelier for Chrome',
        body: 'A browser extension for Chrome, Brave, Edge and Arc lets Atelier work in web pages in tabs of its own (an orange “Atelier” group, never your tabs): it reads them and clicks, types and scrolls in them while your browser stays behind your work. Settings › System › Computer use › Atelier for Chrome shows how to add it.',
      },
      {
        icon: Eye,
        title: 'See what it sees',
        body: 'While a Cowork task works in an app or a web page, the panel beside it shows that window as it last looked and the step it is on. Pop out puts it in a small window that stays on top; ✕ hides it while the task goes on. On a Mac a clay cursor shows where it clicks, and your own pointer doesn’t move.',
      },
      {
        icon: MousePointerClick,
        title: 'Background computer use that works',
        body: 'Atelier works in your apps while they stay behind yours: real clicks, typing and scrolling in Chrome, Slack, VS Code and native apps, and a covered window is drawn for its screenshot. Apps you name yourself, like “keep browsing in Chrome”, are allowed without a card.',
      },
      {
        icon: Gauge,
        title: 'About twice as fast',
        body: 'Opening an app takes one step instead of three, buttons in native apps are pressed directly, and each screenshot lists the window’s controls to aim at. Five sums in Calculator take about 45 seconds instead of 90.',
      },
    ],
    also: [
      'Atelier asks before it accepts terms, a license or a cookie prompt for you.',
      'After you held Esc to stop Full control, background work goes on again once that reply ends.',
      'Lists to choose from and right clicks still need Full control: Atelier asks you for it.',
      'In Bypass, using an app doesn’t ask; taking over the mouse and keyboard still does.',
      'Connectors with many tools load when they’re needed, so each step starts sooner.',
      'What’s new now shows every version since the one you had, with clips of the larger features.',
    ],
  },
  {
    version: '0.6.0',
    intro: 'Atelier CLI: a Code session in your terminal, on your own Atelier server or on its own.',
    highlights: [
      {
        icon: SquareTerminal,
        title: 'Atelier in the terminal',
        body: 'Run atelier in a project folder for a Code session there, with the same tools, permissions and models. Connected to your server it uses the server’s models and keys, and its sessions open here too. Install it with curl -fsSL https://updates.atelierhq.dev/cli | sh.',
        media: { src: cliClip, poster: cliPoster, alt: 'Atelier CLI in a terminal: asked to add uptime to a health check, it reads the server, edits it, writes a test, asks before running the tests, and reports that they pass.' },
      },
      {
        icon: KeyRound,
        title: 'Terminals sign in through the browser',
        body: 'A terminal shows a code and a link; approve it on this server’s page where you are signed in, with a password, a passkey or single sign-on. Approve only a code your own terminal shows. It then appears under Active sessions as Atelier CLI.',
      },
    ],
    also: [
      'The terminal lends this computer’s folders to the server like the desktop app does, and can stay available at login (atelier daemon keep).',
      'On a Mac, macOS asks once whether “atelier” may reach a server on your local network; the answer holds for later versions.',
      'Meet Pip, the terminal app’s mascot.',
    ],
  },
  {
    version: '0.5.5',
    intro: 'Atelier on this computer can be a server for your other devices at home.',
    highlights: [
      {
        icon: Wifi,
        title: 'Share on your network',
        body: 'Settings › Connection › Share on your network: choose a password, and your phone, tablet or another computer opens Atelier on this one in a browser (or finds it in the Atelier app) and signs in as you, with your chats, models and folders. For a network you trust: the connection isn’t encrypted. Turning it off signs every device out.',
      },
    ],
    also: [],
  },
  {
    version: '0.5.4',
    intro: 'Switching between this computer and a server is one page away.',
    highlights: [
      {
        icon: Network,
        title: 'Settings › Connection',
        body: 'Where Atelier runs has a page of its own: this computer or an Atelier server, with the one in use marked. Switch to the other, or to another server, from there; a server has to answer before anything changes, and switching deletes nothing. The profile menu at the bottom of the sidebar says where Atelier runs and opens the page.',
      },
    ],
    also: ['A command that hangs inside the system (a whole-disk search, a network volume) no longer stalls a turn after its timeout.'],
  },
  {
    version: '0.5.3',
    intro: 'Files you attach in Cowork and Code are in the agent’s reach.',
    highlights: [
      {
        icon: FolderInput,
        title: 'Attachments go into the folder',
        body: 'A ZIP, a model file or a spreadsheet you attached reached the model only as its text, or not at all, so the agent couldn’t unpack or open it. Each file you attach in Cowork or Code now goes into the session’s folder (in a project, under .atelier/attachments, which git leaves alone), and the agent is told where.',
      },
    ],
    also: ['An agent looking through its folder shows as “Listed the folder”, not “Read .”.'],
  },
  {
    version: '0.5.2',
    intro: 'Mistral’s models, GLM above all, work through long coding tasks instead of stopping or saving half-written files.',
    highlights: [
      {
        icon: Cloud,
        title: 'GLM no longer saves half a file',
        body: 'When GLM ran out of room in the middle of writing a file, Mistral ended the reply as if the file were complete, and Atelier saved half of it; the model then wrote it again and ran out again. Such a reply is now taken as cut off: nothing in it runs, and the model is asked to send it again, split up.',
      },
      {
        icon: Gauge,
        title: 'Room to think',
        body: 'Mistral counts a model’s reasoning toward its output limit, and GLM can reason tens of thousands of tokens on a bigger task before it writes anything. A turn on a Mistral model that reasons now gets the model’s own limit, as Mistral’s Vibe does, so such replies are no longer cut off with nothing in them.',
      },
    ],
    also: ['Mistral Medium 3.5 shows under its name again (Mistral lists it as mistral-medium-latest now), and GLM 5.2 and DeepSeek’s effort levels are known.', 'Each Mistral model gets only the reasoning efforts its API takes, checked against it.', 'A Mistral reply that fails or shows nothing leaves an outline in the log for Copy diagnostics, without the words of the conversation.'],
  },
  {
    version: '0.5.1',
    intro: 'Co-op guests file the session in their own sidebar and follow its sub-agents and tracks.',
    highlights: [
      {
        icon: Users,
        title: 'Your own sidebar in someone else’s session',
        body: 'Pin a session you joined, rename it, put it in one of your groups, archive it or mark it unread, on a team server and between computers. Only you see it: the session keeps its name and place for the host and the others.',
      },
      {
        icon: GitBranch,
        title: 'Sub-agents and tracks for everyone',
        body: 'Guests on another computer open the transcript of a sub-agent or a track, and in Code the Background tasks pane with what runs and a command’s output. Stopping and clearing background tasks is the host’s.',
      },
    ],
    also: ['File › Join a Co-op Session… in the desktop app opens the dialog to paste an invite link.', 'When this computer’s protected storage refuses co-op’s keys, co-op says so instead of “Internal error”.'],
  },
  {
    version: '0.5.0',
    intro: 'Co-op: work in one session with up to three other people, each writing and watching the agent work. There is no account.',
    highlights: [
      {
        icon: Users,
        title: 'Work in one session together',
        body: 'Click Co-op in a session’s header and send the invite link. The people you let in work in the same conversation and the same folder: each writes their own messages and sees every reply as it is written. You let each person in after comparing four emoji with them. Between two computers the apps meet through an encrypted relay that can’t read what passes; on a team server you add teammates instead.',
      },
      {
        icon: Bot,
        title: 'Your models or theirs',
        body: 'Each person picks whose models answer them: the host’s, within a daily limit the host sets, or their own providers and plans, which run on their own computer with their own keys.',
      },
      {
        icon: ShieldCheck,
        title: 'The host’s computer stays the host’s',
        body: 'In a guest’s turn, commands, anything outside the folder and edits to files that make tools run things ask the host, whatever the permission mode. Questions nobody answers within 5 minutes are declined. A shared session carries no memory, personalization or project context.',
      },
      {
        icon: GitBranch,
        title: 'More together',
        body: 'Ask another model for a second opinion beside the first answer, name a model with @ for one message, and react to messages. A navigator can look over every edit in the others’ turns, and in Code an agent can work on a parallel track in its own git worktree, which the host merges.',
      },
    ],
    also: ['Guests keep a copy of the conversation when co-op ends, unless the host switches that off.', 'The host’s computer stays awake while co-op is on.', 'A server you run yourself can run its own co-op relay.'],
  },
  {
    version: '0.4.4',
    intro: 'A fix for GLM and DeepSeek through Mistral.',
    highlights: [
      {
        icon: MessagesSquare,
        title: 'GLM and DeepSeek on Mistral show their replies',
        body: 'These models, which Mistral hosts for their makers, could answer with nothing on screen while they worked up to their output limit, because Atelier only read Mistral’s own reply format. It now reads theirs too. And a reply that uses its whole output limit without writing anything is tried once more, then stops with a message instead of starting over.',
      },
    ],
    also: [],
  },
  {
    version: '0.4.3',
    intro: 'A fix for conversations that compact often.',
    highlights: [
      {
        icon: MessagesSquare,
        title: 'Earlier messages stay through quick compactions',
        body: 'When a session compacted twice in quick succession, as it can with a small context window and large tool results, the conversation could lose everything before its newest reply, the Compacted session lines included, until it was opened again. It now keeps them.',
      },
    ],
    also: [],
  },
  {
    version: '0.4.2',
    intro: 'Assistants can speak, make music and sound effects. Mistral joins the providers, Vibe plan included. Edits show where they are in the file, and a session can move to another folder.',
    highlights: [
      {
        icon: Volume2,
        title: 'Speech, music and sound effects',
        body: 'Add an audio provider in Settings › Media, such as ElevenLabs, OpenAI, Google Gemini or a server on your own computer like Kokoro or ComfyUI, and ask for something to hear: a text read aloud in a voice, a song, a sound effect. It plays right in the conversation, with its waveform to seek on.',
      },
      {
        icon: Cloud,
        title: 'Mistral, and your Vibe plan',
        body: 'Add Mistral in Settings › Admin › Providers with a key from Mistral’s console, or choose Mistral Vibe and paste the Vibe key from your Le Chat Pro or Team plan to use its allowance instead of paying per token. Large 4, Medium 3.5, Small 4, Codestral and the rest are listed with their reasoning levels, and the context ring shows how much of the month’s Vibe allowance is used.',
      },
      {
        icon: FileDiff,
        title: 'Line numbers and the whole file for every edit',
        body: 'An edit in the conversation now shows the file’s line numbers and a few lines above and below the change. Show the whole file, in the corner of the diff, opens the whole file as it is now with that change in place, scrolled to it. Edits from before this version keep their old diff.',
      },
      {
        icon: FolderInput,
        title: 'Move a session to another folder',
        body: 'Click the folder in a Code or Cowork session’s header and pick another of your folders on the same computer, or open one. The conversation goes on there, the model is told, and Undo moves it back. A reply that is running finishes first.',
      },
    ],
    also: ['Permission cards show the lines around an edit too.', 'Rewind after a folder change restores each file in its own folder. It used to write the old folder’s files into the new one.', 'The clock under a running reply starts again from zero on Retry, instead of counting from when the message was first sent.', 'Leaving Ultracode no longer leaves faint cells on the effort slider the next time it opens.'],
  },
  {
    version: '0.4.1',
    intro: 'Atelier keeps its icon on Windows.',
    highlights: [
      {
        icon: AppWindow,
        title: 'The taskbar icon survives updates',
        body: 'After an update Windows could show a blank page instead of Atelier’s icon in the taskbar and on its shortcuts, because the update replaces Atelier.exe and Windows kept what it saw while the file was gone. Atelier’s windows now carry the icon themselves, and its shortcuts and taskbar pins take theirs from a copy that updates never touch. Shortcuts that are already blank are mended the first time this version starts.',
      },
    ],
    also: [],
  },
  {
    version: '0.4.0',
    intro: 'Video generation, drawing over part of an image to change it, limits and an activity log for shared servers, and computer use on Linux.',
    highlights: [
      {
        icon: Film,
        title: 'Video generation',
        body: 'Image providers can make video now: ComfyUI workflows, SwarmUI, fal, Replicate, OpenRouter, xAI, Black Forest Labs and Gemini. Ask for a clip in Chat, Code or Cowork and it plays in the conversation, can be saved to your folder, and is kept in Images with a filter for videos. None of these has run against a real service yet.',
      },
      {
        icon: Images,
        title: 'Change part of an image',
        body: 'Brush over an area of a generated image, say what should change there, and only that area is redone. Generated images can also be used inside artifacts and visuals.',
      },
      {
        icon: Gauge,
        title: 'Limits for shared servers',
        body: 'Admins can limit tokens, cost and requests per person, with exceptions for single people. People see their own usage against their limits, and a warning at 80%.',
      },
      {
        icon: History,
        title: 'An activity log',
        body: 'Settings › Admin › Activity records who signed in, who changed accounts, providers, settings and limits, and when. It never records secrets, and it can be exported.',
      },
      {
        icon: Monitor,
        title: 'Computer use on Linux',
        body: 'The assistant can use apps on a Linux desktop running X11: Full control and asking per app, with the same safeguards as on the Mac and Windows. Wayland sessions are limited to apps that run through XWayland.',
      },
      {
        icon: ShieldCheck,
        title: 'Stricter and kinder permissions',
        body: 'Working outside the workspace folder now works on a server too, and one approval covers a folder in Ask mode. Hidden models can’t be used by name, a file is only readable by the account it belongs to, and web fetches can’t be redirected to your own network. Copy diagnostics in Settings › System makes bug reports easy without sending anything on its own.',
      },
    ],
    also: [
      'The model you pick in a conversation is the one the next one starts with (Settings › General turns this off).',
      'Windows downloads are smaller: one installer for each type of processor.',
      'Log out and Change setup no longer wait on slow file watchers.',
      'Your data export includes images that only exist inside messages.',
      'The settings close button no longer sits over Log out.',
    ],
  },
  {
    version: '0.3.1',
    intro: 'Fixes from the first day of 0.3.0.',
    highlights: [
      {
        icon: AppWindow,
        title: 'Updating a server no longer breaks the app',
        body: 'A desktop app connected to a server that was updating to 0.3.0 could show only “Something went wrong!” until it was quit from Task Manager. It now carries on through the update, and if a window ever breaks, it says what happened and offers Reload.',
      },
      {
        icon: Link,
        title: 'Windows shortcuts mend themselves',
        body: 'A desktop, Start menu or taskbar shortcut to Atelier that lost its icon, or points at an Atelier that moved, is fixed when Atelier starts. After every update Atelier rewrites them, so Windows shows the icon again.',
      },
    ],
    also: [],
  },
  {
    version: '0.3.0',
    intro: 'Atelier makes images now, on your own GPU or through any major service, right in the conversation. Permission cards tell you more, too.',
    highlights: [
      {
        icon: Images,
        title: 'Image generation',
        body: 'Add an image provider in Settings › Admin › Image providers: ComfyUI, Forge, SwarmUI, InvokeAI and other servers of your own, or OpenAI, Google, Black Forest Labs, Stability, xAI, OpenRouter, fal, Replicate and more. Then any text model that can call tools can make images in Chat, Code and Cowork. A frame in the final shape shows live progress, and on most local servers you watch the picture form. Ask for a change and it edits that image; in Code and Cowork it can save one to your folder, and Rewind undoes it. Images in the sidebar keeps everything you’ve made. Nothing changes until you add a provider.',
      },
      {
        icon: Cpu,
        title: 'Text and images on one GPU',
        body: 'If an image server shares a GPU with a local text model, set Shares a GPU with on its provider: they take turns in one queue, and the text model steps aside while the image renders. On a server, your own ComfyUI or Forge works from your sessions through the desktop app, under Settings › Your models.',
      },
      {
        icon: ShieldCheck,
        title: 'Permission cards say more',
        body: 'Deny with reason tells the assistant why, so it can take another route. The diff shows real line numbers, and Show the whole file opens the change in place with the code around it, so you can decide without another editor. Settings › Code › Permissions › Explain each change adds a short reason to every edit; it’s off by default because it costs tokens.',
      },
      {
        icon: AppWindow,
        title: 'Atelier opens as Atelier',
        body: 'The hidden browser window behind ChatGPT Chat could keep Atelier running after you closed it, and opening Atelier then showed that window instead, with only Task Manager as a way out. Closing Atelier’s last window now quits it, and opening it always shows Atelier.',
      },
    ],
    also: ['Every image that opens big now zooms and pans.', 'A model that can’t see images no longer gets them from tools, which could make a provider refuse the whole request.'],
  },
  {
    version: '0.2.15',
    intro: 'Connect your identity provider from the desktop app, without going to a browser.',
    highlights: [
      {
        icon: KeyRound,
        title: 'Connected sign-ins in the desktop app',
        body: 'In Settings › Account › Connected sign-ins, Connect opens your provider’s sign-in in a small window that closes by itself when you’re done, and you can disconnect it there too. If the app reaches your server at a different address than your browser does, your provider needs that address’s redirect URI as well. Providers that refuse app windows, such as Google, can still be connected with Open in browser.',
      },
    ],
    also: ['Links to a setting reach it even when its section loads a moment later.'],
  },
  {
    version: '0.2.14',
    intro: 'Sign in to a server through your own identity provider, and two fixes for computer use on Windows.',
    highlights: [
      {
        icon: KeyRound,
        title: 'Single sign-on',
        body: 'In a browser, people can sign in to an Atelier server through Authentik, Keycloak, Google or anything else that speaks OpenID Connect. An admin adds the provider in Settings › Admin › Server › Single sign-on and chooses what happens to someone new: they wait for approval, get an account right away or are turned away. An existing account connects it once in Settings › Account › Connected sign-ins. The desktop app keeps signing in with passwords.',
      },
      {
        icon: MousePointerClick,
        title: 'Computer use on Windows',
        body: 'Atelier stays on the taskbar when the assistant takes over and comes back as it was; before, it could look like it had quit. Text typed in Full control comes out right in apps like Notepad, which could show repeated letters. It now types about 30 characters a second.',
      },
    ],
    also: ['Settings › System shows the copyright under the version.'],
  },
  {
    version: '0.2.13',
    intro: 'Background computer use works in the background now, and the assistant isn’t thrown off when you use your computer.',
    highlights: [
      {
        icon: MousePointerClick,
        title: 'Background works in the background',
        body: 'With Background chosen in Settings › System › Computer use, the assistant works in one app’s window at a time without your mouse and keyboard: it sees the window even when others cover it and clicks and types in it while you keep working. A small note says which app it works in. Dragging and zooming still need Full control, which it asks for.',
      },
      {
        icon: ShieldCheck,
        title: 'You and the assistant on one computer',
        body: 'Moving the mouse while it works changes nothing; when you click or type it waits until you stop and carries on. Holding Esc gives you the computer back without ending the reply: the assistant finishes another way, or says what it couldn’t do and why.',
      },
    ],
    also: [
      'Browsers start with full use on the access card, like other apps, and the assistant asks again when it needs more in an app.',
      'The assistant replaces a field’s text instead of adding to it, and fixes slips without reloading the page.',
    ],
  },
  {
    version: '0.2.12',
    intro: 'Computer use comes to Windows, and Atelier no longer stays invisible when its start goes wrong.',
    highlights: [
      {
        icon: MousePointerClick,
        title: 'Computer use on Windows',
        body: 'Turn it on in Settings › System › Computer use: the assistant in Code and Cowork can see and use your apps, as on the Mac. Windows asks for no permissions; shortcuts use Ctrl, and apps running as administrator can’t be used. Your password managers start on the denied list, and holding Esc for a second stops it.',
      },
      {
        icon: ShieldCheck,
        title: 'A start that goes wrong says so',
        body: 'On Windows, Atelier could keep running in the background without ever showing its window. Now a start that fails explains why and where the details are, a window that doesn’t appear is shown after a few seconds, and opening Atelier again brings its window back.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.11',
    intro: 'The assistant can use your Mac, and the message box suggests your next reply.',
    highlights: [
      {
        icon: MousePointerClick,
        title: 'Computer use (macOS)',
        body: 'Turn it on in Settings › System › Computer use, give Atelier Accessibility and Screen recording, and the assistant in Code and Cowork can see and use your apps. Full control takes over your computer as it is; Background asks for each app first. The screen’s edges glow while it works, holding Esc for a second stops it, and when it’s done Atelier comes back to the front. Clicks and typing follow your permission mode like any action, and your denied apps (password managers to start with) stay off-limits.',
      },
      {
        icon: MessageSquareText,
        title: 'Suggested replies',
        body: 'When a reply ends in Code or Cowork, the empty message box shows a short guess at your next message in grey, like “push it” when that’s what you usually say. Tab puts it in as your own text. It comes back whenever the box is empty, until you send.',
      },
    ],
    also: [
      'The assistant does the work you ask for, also when you ask it as a question (“can you start?”).',
      'A session the assistant moved to another folder shows that folder in the sidebar, the Terminal and the Run button.',
      'Several windows, devices and the browser stay in step: branches, deleted chats, SSH questions, side chats, projects and lent folders.',
      'Run in terminal works for PowerShell code blocks.',
    ],
  },
  {
    version: '0.2.10',
    intro: 'The commands the assistant runs are color-coded.',
    highlights: [
      {
        icon: SquareTerminal,
        title: 'Color-coded commands',
        body: 'Commands in Code and Cowork steps, in Background tasks and in the “Allow Atelier to run …?” prompt are highlighted like code blocks, in your syntax themes: bash, PowerShell when a command reads like it, and a here-document in its own language, so a Python script passed to python3 reads as Python.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.9',
    intro: 'Give the assistant an MCP server and it can use it, and connectors that can’t be reached say why.',
    highlights: [
      {
        icon: Blocks,
        title: 'Hand the assistant an MCP server',
        body: 'Paste an MCP server’s address, like Fusion 360’s http://127.0.0.1:27182/mcp, into any conversation: the assistant asks to add it, and once you click Add connector its tools work right away in that conversation. On a server it becomes one of your own connectors, reached through the desktop app where you clicked Add.',
      },
      {
        icon: Plug,
        title: 'Clear connector errors',
        body: 'A connector that can’t be reached now says where and why, like “Can’t reach 127.0.0.1:27182: nothing answers there”, instead of “fetch failed”. On a server, an admin connector at localhost explains that this address is the server itself and points to Your connectors.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.8',
    intro: 'Connected to a server, the desktop app keeps what it does on your computer: the server keeps your chats and settings in sync, and your computer lends the rest.',
    highlights: [
      {
        icon: Server,
        title: 'SSH hosts and No folder on a server',
        body: 'Code sessions on an SSH host go out from your computer, with its ssh, keys and known hosts, and a session without a folder gets one made on your computer. Each needs your say-so once on that computer; Settings › System lists what it lends, with Remove.',
      },
      {
        icon: Blocks,
        title: 'Your own connectors',
        body: 'Customize › Connectors › Your connectors: anyone can add connectors only they use, with keys only they give. One that runs a program runs it on your computer, and only the exact command you allowed there. Import from Claude Code works there too.',
      },
      {
        icon: FileText,
        title: 'Your computer’s config in Code',
        body: 'A Code session in a folder on your computer gets your ~/.claude and ~/.atelier instructions, skills, commands, agents and Claude Code plugins from that computer, as when it runs on its own. Customize lists them “From” that computer.',
      },
      {
        icon: Cpu,
        title: 'Models on your computers',
        body: 'Settings › Your models adds the Ollama, llama.cpp or LM Studio on your computer, or its ChatGPT Chat. Only you see them, under your computer’s name in the model menu, while that computer is connected.',
      },
    ],
    also: ['Settings › Admin › Models: the list of models in use is now called Enabled, next to Browse catalog.'],
  },
  {
    version: '0.2.7',
    intro: 'Calmer focus rings, and a tidier Settings list.',
    highlights: [
      {
        icon: Keyboard,
        title: 'Focus rings only when you use Tab',
        body: 'The blue frame around a button or field now shows only after you press Tab, and goes away at your next click. A click, a shortcut or the keys of a screenshot no longer light anything up.',
      },
      {
        icon: SlidersHorizontal,
        title: 'Settings › Shortcuts',
        body: 'The keyboard shortcuts page is called Shortcuts in the Settings list, which keeps every page name on one line.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.6',
    intro: 'Your ChatGPT plan’s limits everywhere, answers from another model, replies read aloud and shortcuts of your own.',
    highlights: [
      {
        icon: Gauge,
        title: 'Plan limits in Chat and Cowork',
        body: 'Click the context ring under the message box: it shows how full the conversation is and, with ChatGPT Plan, how much of your 5-hour and weekly limits you have used. From 90% a line above the message box says so. Click “Resets in …” to see the time it resets instead, on your computer’s 12- or 24-hour clock.',
      },
      {
        icon: Repeat2,
        title: 'Retry with another model',
        body: 'Click the model name under a reply and pick another model: it answers the same message again as a new version of the reply, and the conversation goes on with it. The arrows switch between the versions.',
      },
      {
        icon: Volume2,
        title: 'Read aloud',
        body: 'The speaker button under a reply reads it with one of your computer’s own voices, so nothing is sent anywhere. Code blocks and link addresses are skipped, and a German reply gets a German voice.',
      },
      {
        icon: Keyboard,
        title: 'Your own keyboard shortcuts',
        body: 'Settings › Shortcuts changes the keys for a new chat, search, settings, the sidebar, uploads and more, or turns one off. Keys already in use are refused with the reason, and the menu bar shows yours.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.5',
    intro: 'ChatGPT Chat lists its models on every system language, and a security update.',
    highlights: [
      {
        icon: MessagesSquare,
        title: 'ChatGPT Chat’s models in any language',
        body: 'On a computer set to German (or any language but English), ChatGPT Chat showed only “ChatGPT Chat” instead of ChatGPT’s own models and their effort steps. Its window now always opens ChatGPT in English, which Atelier reads.',
      },
      {
        icon: ShieldCheck,
        title: 'Safer connectors and math',
        body: 'The library Atelier talks to connectors (MCP servers) with is updated to fix how it handles HTTP requests and sign-ins, and the math renderer to fix a way around its safety checks.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.4',
    intro: 'A smoother first start, on the desktop and on a server.',
    highlights: [
      {
        icon: MessagesSquare,
        title: 'Straight to the chat',
        body: 'With no model set up yet, Atelier opens on the normal chat. The model menu under the message box offers Add a provider, which shows what Atelier found on this computer.',
      },
      {
        icon: Server,
        title: 'The server setup installs Docker for you',
        body: 'Run curl -fsSL https://updates.atelierhq.dev/install | sudo sh: on Linux it installs or starts Docker itself when it is missing, and the download shows a bar per image instead of scrolling lines.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.3',
    intro: 'A small release that keeps updates coming on every Mac.',
    highlights: [
      {
        icon: RefreshCw,
        title: 'Mac updates no longer get stuck',
        body: 'An update that was downloaded but never installed could stop every later one with “Couldn’t download Atelier …: ENOTEMPTY”. The update folder is now cleared properly, so new versions arrive again.',
      },
    ],
    also: [],
  },
  {
    version: '0.2.2',
    intro: 'A server is now one command to set up, the update settings say what is going on, and the version number moves on to 0.2.',
    highlights: [
      {
        icon: Server,
        title: 'Set up a server with one command',
        body: 'On a Linux or macOS machine, curl -fsSL https://updates.atelierhq.dev/install | sudo sh starts a setup wizard: it checks the machine, asks how people will reach the server, starts it, tests the address like a browser would and creates your account.',
      },
      {
        icon: RefreshCw,
        title: 'Clearer update settings',
        body: 'A copy of Atelier that has nowhere to look for updates now says so and points to the Releases page, instead of talking about servers.',
      },
    ],
    also: [
      'Since 0.1.10: agents can read the time and their plan limits, one call stops all background work, and messages show how long ago they were sent.',
    ],
  },
  {
    version: '0.1.11',
    intro: 'Agents can tell the time and see their limits, stopping background work takes one call, and messages show how long ago they were sent.',
    highlights: [
      {
        icon: Clock,
        title: 'Agents know the time and their limits',
        body: 'An agent can read the date and time without searching the web. On a ChatGPT plan or a paid API it can also see how much of the weekly and 5-hour limit, or of the cost, is used, so it can tell you before a long job runs into one.',
      },
      {
        icon: ListX,
        title: 'Stop all background work at once',
        body: 'Ask an agent to stop the background tasks and it stops every command, sub-agent and loop in one call instead of one by one.',
      },
      {
        icon: Timer,
        title: 'Times that mean something',
        body: 'A finished message shows how long ago it was sent; click it for the exact date and time. The running line counts the whole turn, from your message to the reply, instead of starting over with every step.',
      },
    ],
    also: [
      'The Reply button over selected text keeps its solid background when you point at it.',
      'Settings changed in quick succession can no longer bring an older value back.',
    ],
  },
  {
    version: '0.1.10',
    intro: 'ChatGPT gets a second way in, thinking becomes a switch you control, and a handful of permission gaps are closed.',
    highlights: [
      {
        icon: MessagesSquare,
        title: 'ChatGPT Chat, experimental',
        body: 'A second way to use your ChatGPT plan: Atelier drives a signed-in browser window, so you get ChatGPT’s own models and thinking levels, images and PDFs, and tools that run on your computer. It’s unofficial and can break whenever ChatGPT changes, so adding it starts with a warning.',
      },
      {
        icon: SlidersHorizontal,
        title: 'Thinking and effort that fit the model',
        body: 'Models that can only think on or off now have a Thinking switch in the effort menu. For ChatGPT Chat, the steps ChatGPT itself offers, Instant to Pro, become the notches of the slider.',
      },
      {
        icon: Cpu,
        title: 'Local models sized to your GPU',
        body: 'Enter the video memory you can spare, in GB, and Atelier works out each Ollama model’s context window from the model itself. Settings › Models lists what you have and a catalog of what you could add.',
      },
      {
        icon: ShieldCheck,
        title: 'Tighter permissions',
        body: 'A codespace asks “Trust this workspace?” before its hooks run, “Always allow” for a file outside your project covers only that folder, and a hook’s “allow” no longer skips your ask rules. On a server, accounts can’t reach each other’s chat sandbox.',
      },
      {
        icon: RefreshCw,
        title: 'You decide when Atelier checks for updates',
        body: 'Settings › System has a switch for the automatic check. Off, Atelier asks no update server anything until you press Check now.',
      },
    ],
    also: [
      'Cowork and Code now start on “Default model for everyone”, as Chat always did.',
      'A model that has gone quiet says so, and a plan’s usage limit ends the turn at once instead of retrying ten times.',
      'On a server, remote control lets you continue a conversation on another device, or keep one private to its device.',
      'ChatGPT Pro shows as Pro 100, Pro 200 or Pro 500, with only its weekly limit.',
      'The personality presets are now called Technical and Relaxed.',
    ],
  },
];

/** The notes for exactly this version, or none (a development build has nothing to announce). */
export function releaseNotesFor(version: string): ReleaseNotes | undefined {
  return RELEASE_NOTES.find((notes) => notes.version === version);
}

/** How many versions the dialog shows at most; anything older is in the full changelog. */
export const MAX_VERSIONS = 8;

/**
 * Everything new since the version the person had (`from`) up to the one they run (`to`), newest first: one entry per
 * version with notes. Without `from` (they never saw any), only `to`'s own; nothing when `to` has none (a development
 * build), so the dialog never opens on old news alone.
 */
export function releaseNotesSince(from: string | null | undefined, to: string): ReleaseNotes[] {
  const current = releaseNotesFor(to);
  if (!current) return [];
  if (!from) return [current];
  const range = RELEASE_NOTES.filter((n) => compareVersions(n.version, from) > 0 && compareVersions(n.version, to) <= 0).sort((a, b) => compareVersions(b.version, a.version));
  return range.length ? range : [current];
}
