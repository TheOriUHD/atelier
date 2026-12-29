/**
 * Dictated words in a message box the person can edit while they speak (ARCHITECTURE §27).
 *
 * The newest words are "live": drawn grey, and still changed by the speech service. The person may click into the text and
 * change anything, live words included. The next words they say then settle everything that stands there (it is ordinary
 * text from then on), and only what is said from that moment on is live again, after what was dictated before.
 *
 * The service always sends everything it has heard since the start, and may still reword its last words. So the part that
 * is settled is found again in each update by its letters alone, whatever became of its spaces, capitals and commas.
 *
 * apps/ios/Sources/SpokenText.swift does the same; keep the two and their tests alike.
 */
export interface SpokenText {
  /** What the box shows, and which part of it is live. */
  value: string;
  from: number;
  to: number;
  /** The ordinary text the live words stand in: before and after them. */
  before: string;
  after: string;
  /** The box with nothing live in it. */
  base: string;
  /** Everything heard, and the part of it that is ordinary text by now. */
  heard: string;
  settled: string;
  /** The person changed something since the last words. */
  edited: boolean;
}

const letter = /[\p{L}\p{N}]/u;
const hasLetters = (text: string) => letter.test(text);

export function startSpoken(text: string, from = text.length, to = from): SpokenText {
  return { value: text, from, to: from, before: text.slice(0, from), after: text.slice(to), base: text, heard: '', settled: '', edited: false };
}

/** The letters of a text, lowercase, and where each ends in it. */
function letters(text: string): { chars: string[]; ends: number[] } {
  const chars: string[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const c of text) {
    at += c.length;
    if (letter.test(c)) {
      chars.push(c.toLowerCase());
      ends.push(at);
    }
  }
  return { chars, ends };
}

/** How many of the settled letters are looked for, and how far from their old place they may have moved. */
const LOOK = 60;
const DRIFT = 30;

/** Where the settled words end in what was heard now: the place that fits their letters best, nearest to where they ended. */
export function settledEnd(heard: string, settled: string): number {
  const old = letters(settled).chars;
  if (!old.length) return 0;
  const now = letters(heard);
  const tail = old.slice(-LOOK);
  const start = Math.max(0, old.length - tail.length - DRIFT);
  const text = now.chars.slice(start, old.length + DRIFT);
  // Edit distance of the tail against any stretch of the text (it may begin anywhere, unless the tail is all there is).
  const whole = tail.length === old.length;
  let row = Array.from({ length: text.length + 1 }, (_, i) => (whole ? i : 0));
  tail.forEach((c, i) => {
    const next = [i + 1];
    for (let j = 1; j <= text.length; j++) next[j] = Math.min(row[j - 1]! + (text[j - 1] === c ? 0 : 1), row[j]! + 1, next[j - 1]! + 1);
    row = next;
  });
  const expected = old.length - start;
  let best = 0;
  for (let j = 1; j <= text.length; j++)
    if (row[j]! < row[best]! || (row[j] === row[best] && Math.abs(j - expected) < Math.abs(best - expected))) best = j;
  const count = start + best;
  return count === 0 ? 0 : now.ends[count - 1]!;
}

/** Writing without spaces between words: what follows the settled part is new words, never the rest of one. */
const NO_SPACES = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/** What is new after the settled words: the rest of a word that was still being heard, a comma or full stop right after it, the new words. */
function afterSettled(heard: string, settled: string): { rest: string; mark: string; words: string } {
  if (!settled) return { rest: '', mark: '', words: heard.trim() };
  const all = heard.slice(settledEnd(heard, settled));
  const rest = NO_SPACES.test(all) ? '' : (/^[\p{L}\p{N}\p{M}'’]+/u.exec(all)?.[0] ?? '');
  const mark = /^[^\p{L}\p{N}\s]+/u.exec(all.slice(rest.length))?.[0] ?? '';
  return { rest, mark, words: all.slice(rest.length + mark.length).trim() };
}

const lastWord = (text: string) => /[\p{L}\p{N}\p{M}'’]+$/u.exec(text)?.[0] ?? '';
const spaced = (left: string, right: string) => !!left && !!right && !/\s$/.test(left) && !/^\s/.test(right) && !(NO_SPACES.test(left.at(-1)!) && NO_SPACES.test(right));

/** Everything heard so far came in. `grew`: with new words, after which the caret belongs. */
export function hearSpoken(s: SpokenText, heard: string): { text: SpokenText; grew: boolean } {
  if (!s.edited) {
    const found = afterSettled(heard, s.settled);
    // The mark belongs to the word before it, unless one stands there already.
    const mark = letter.test(s.before.at(-1) ?? '') ? found.mark : '';
    const live = mark + (spaced(mark, found.words) ? ' ' : '') + found.words;
    const grew = letters(heard).chars.length > letters(s.heard).chars.length;
    if (!live) return { text: { ...s, heard, value: s.base, from: s.before.length, to: s.before.length }, grew };
    const before = !mark && spaced(s.before, live) ? `${s.before} ` : s.before;
    const after = spaced(live, s.after) ? ` ${s.after}` : s.after;
    return { text: { ...s, heard, value: before + live + after, from: before.length, to: before.length + live.length }, grew };
  }
  const { rest, words } = afterSettled(heard, s.heard);
  let { value, to } = s;
  let seen = s.heard;
  // The word that was still being heard when the person began to edit is finished, if it still stands there.
  const word = lastWord(s.heard);
  if (rest && word && lastWord(value.slice(0, to)) === word && !letter.test(value[to] ?? '')) {
    value = value.slice(0, to) + rest + value.slice(to);
    to += rest.length;
    seen = heard.slice(0, settledEnd(heard, s.heard) + rest.length);
  }
  if (!hasLetters(words)) return { text: { ...s, value, to, heard: seen }, grew: false };
  // New words: all that stands there is ordinary text now. They go on after the dictated part, or at the end of the box.
  const end = s.after === '' ? value.length : to;
  const settled: SpokenText = { value, from: end, to: end, before: value.slice(0, end), after: value.slice(end), base: value, heard: seen, settled: seen, edited: false };
  return { text: hearSpoken(settled, heard).text, grew: true };
}

/** The person changed the box to `value`: the live part keeps to its words, grown or shrunk by what was changed in it. */
export function editSpoken(s: SpokenText, value: string): SpokenText {
  if (value === s.value) return s;
  const most = Math.min(value.length, s.value.length);
  let start = 0;
  while (start < most && value[start] === s.value[start]) start++;
  let tail = 0;
  while (tail < most - start && value[value.length - 1 - tail] === s.value[s.value.length - 1 - tail]) tail++;
  const oldEnd = s.value.length - tail;
  const grown = value.length - s.value.length;
  // A place behind the change moves with it; one inside it goes to its nearer edge. What is typed at the end of the live
  // words joins them; with none, it is ordinary text before their place.
  const to = s.to >= oldEnd ? s.to + grown : Math.min(s.to, start);
  const from = s.from === s.to ? to : s.from > start && s.from >= oldEnd ? s.from + grown : Math.min(s.from, start);
  return { ...s, value, from, to, edited: true };
}

/** What stays when the dictation is dropped: everything but the words still live. */
export function dropSpoken(s: SpokenText): { value: string; caret: number } {
  if (!s.edited) return { value: s.base, caret: s.before.length };
  const before = s.value.slice(0, s.from);
  const after = s.value.slice(s.to);
  return { value: /\s$/.test(before) && (!after || /^\s/.test(after)) ? before.slice(0, -1) + after : before + after, caret: Math.min(s.from, before.length) };
}
