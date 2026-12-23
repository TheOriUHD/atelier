# How to write a widget

A widget is one script in an artifact of type `widget`. The person's iPhone, iPad and Mac run it themselves and draw it with their own controls. It calls `widget({ … })` once:

```js
widget({
  hosts: ["api.open-meteo.com"],  // every host that fetch and Image use; leave out when none
  refresh: 60,                    // minutes between two load() runs, 15 or more; the device may wait longer
  state: { glasses: 0, day: "" }, // what taps change; kept, and the same on all their devices
  async load(ctx) { … return data },          // optional: gets data; what it returns is ctx.data
  actions: { add(ctx, by) { ctx.state.glasses += by } }, // what buttons do
  times(ctx) { return [ms, …] },  // optional: later moments when it should be drawn again without new data
  view(ctx) { return VStack(…) }, // what it shows: one element, no waiting, no side effects
});
```

`ctx` has `state`, `data` (null until load has worked once), `feed` (what you put in with the Widget tool's `data`, or null), `size` ("small", "medium", "large", "extraLarge" on iPad and Mac, "rectangular" and "circular" on the lock screen), `width` and `height` in points, `now` (ms), `today` ("2026-03-09", local), `locale`, `timeZone`, `error` (why the last load failed, or null). Actions and load may use `await`; `ctx.reload()` in an action runs load again.

## Elements
`Type("text or first value", { props }, child, child, …)`; null and false children are skipped.
- Layout: `VStack`, `HStack`, `ZStack` with `gap` (6 unless given); `Grid({ columns, gap })`; `Spacer()` pushes apart; `Divider()`; `Box` groups one thing.
- `Text("…", { size, weight, lines, fit, textAlign, caps, strike })`: `fit: true` shrinks one line to its room. Weight: regular, medium, semibold, bold, heavy.
- `Time(ms, { style })`: keeps going by itself; "relative" ("in 2 h"), "timer" (counts down or up by the second), "time", "date".
- `Icon("droplet", { size, color, fill: true })`: Lucide's names. `Image("https://…", { width, height, fit: "cover" })`.
- `Ring(0.4, { size, line, track }, child)`, `Bar(0.4, { height, track })` with a share from 0 to 1. `Chart({ type: "bar" | "line" | "area", values, labels, goal, highlight, height })`: `highlight` is the index to stress.
- `Button({ do: "add", with: 1 }, child)` runs an action. `Link("https://…", child)` opens a page.
- Every element takes `padding` (number or { x, y, top, bottom, left, right }), `background` (a colour, or 2 to 4 for a gradient from top to bottom), `radius` (number or "round"), `width`, `height`, `grow` (true, "width" or "height": takes the free room), `align` ("left", "center", "right", "top", "bottom", or two as in "top left"), `opacity`, `border`, `color`, `size` and `weight` (passed on to what is inside), `font` ("rounded", "serif", "mono"), `label` (for VoiceOver), `private: true` (hidden on a locked screen).
- Colours: `ink`, `muted`, `faint`, `accent`, `paper`, red, orange, yellow, green, mint, teal, blue, indigo, purple, pink, brown, gray, white, black, "#RRGGBB", or `{ light, dark }`.
- The outermost element fills the widget. Its `background` is the widget's (`paper` unless given), and it has 16 points of padding unless it sets its own.

## What it can do
- `fetch(url, { headers })`: HTTPS, GET or POST, only `hosts`, no keys or passwords in the script. Read the address once with WebFetch first, so the code fits the real answer.
- `await ask("…")`: a short text from the person's model, in load or an action, 30 times a day. Prefer code where code will do.
- No timers, sound, scrolling, typing, animation or DOM. It is drawn at a load, a tap, a moment from `times`, and midnight.
- For what needs you or a connector (their calendar, mail, a morning brief): show `ctx.feed`, fill it now with the Widget tool's `data`, and offer a scheduled task that does it again. State its id and the JSON shape in that task's prompt.

## A good widget
- One glance, one answer: the main thing large, one or two lines around it. Never a small web page. Plain words, no title that only repeats the name, no "tap to …".
- Every size is its own design: small has one value and at most one button; medium adds a second column or a chart; large adds a list or history. On the lock screen only a value or two, no buttons, no background: it is drawn in one colour.
- About 6 lines of 15 points fit in small and medium, 18 in large. Buttons at least 32 high.
- It reads well before the first data, with an old value after a failed load, and at the end (all done, zero, nothing on). Anything a tap changes has a way back.
- "Today" starts again by itself: keep the day in the state and compare it with `ctx.today`, in the view and in the action.
- One accent colour, room around things, text in `ink` and `muted`; colours that hold in light and dark. Numbers and dates in the person's language and with `ctx.locale`.

## Example
```js
const GOAL = 8;
const drunk = (ctx) => (ctx.state.day === ctx.today ? ctx.state.glasses : 0);
const set = (ctx, n) => { ctx.state = { day: ctx.today, glasses: Math.max(0, n) }; };

widget({
  state: { day: "", glasses: 0 },
  actions: {
    add(ctx) { set(ctx, drunk(ctx) + 1); },
    undo(ctx) { set(ctx, drunk(ctx) - 1); },
  },
  view(ctx) {
    const n = drunk(ctx);
    if (ctx.size === "circular") return Ring(n / GOAL, { size: 60, line: 6 }, Text(n, { size: 22, weight: "bold" }));
    if (ctx.size === "rectangular") return VStack({ align: "left", gap: 4 }, Text(`${n} of ${GOAL} glasses`, { weight: "semibold" }), Bar(n / GOAL));
    const big = ctx.size === "large" || ctx.size === "extraLarge";
    const ring = Ring(n / GOAL, { size: big ? 190 : 84, line: big ? 20 : 10, color: "blue" }, VStack({ gap: 0 }, Text(n, { size: big ? 60 : 28, weight: "bold", font: "rounded" }), Text(`of ${GOAL}`, { size: big ? 17 : 11, color: "muted" })));
    const add = Button({ do: "add", grow: "width", height: 34, radius: "round", background: "blue", color: "white", label: "Add a glass" }, Icon("plus", { size: 15, weight: "bold" }));
    const undo = n > 0 && Button({ do: "undo", width: 34, height: 34, radius: "round", background: "faint", label: "Take one back" }, Icon("minus", { size: 15 }));
    if (ctx.size === "small") return VStack({ gap: 8 }, ring, HStack({ gap: 8 }, undo, add));
    if (big) return VStack({ gap: 20 }, Text("Water", { size: 20, weight: "semibold" }), ring, HStack({ gap: 8 }, undo, add));
    return HStack({ gap: 18 }, ring, VStack({ align: "left", gap: 4, grow: true }, Text(n >= GOAL ? "Done for today" : `${GOAL - n} to go`, { size: 20, weight: "semibold" }), Text("glasses of water", { size: 14, color: "muted" }), Spacer(), HStack({ gap: 8 }, undo, add)));
  },
});
```

Every version is tried at once in all sizes, with its load and its buttons, and the result tells you what is broken or cut off: correct that with `update` before you answer. They see it in the chat, in every size, and can use its buttons there; a change they ask for goes into the same artifact. Then tell the person in a sentence or two what it does and, the first time, how it gets to the Home Screen: on iPhone and iPad, hold the Home Screen, Edit, Add Widget, Atelier; on a Mac, right-click the desktop, Edit Widgets, Atelier. The size is chosen while adding it. It shows their newest widget; which one it shows is changed by holding it, Edit Widget. It needs Atelier 1.1 or later on the iPhone or iPad.
