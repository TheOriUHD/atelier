/**
 * What the model says a step is for ("Finding where prices are rounded"), written with the call itself. The core adds
 * the field to a tool's schema (core/tools/step-purpose.ts) and takes it off again before the tool runs; the stored call
 * keeps it, so the transcript, the terminal and the phone all read it from there.
 */

/** The input field that holds it. An unusual name, so it doesn't meet a connector's own `description` or `reason`. */
export const STEP_FIELD = 'step_purpose';

/** Longest line `stepLine` returns. */
export const STEP_LINE_MAX = 120;

/** Tools that had such a line of their own before, and so don't get the field: where they keep it. */
export const OWN_STEP_FIELDS: Readonly<Record<string, string>> = { Bash: 'description', Agent: 'description', Browser: 'summary' };

const fields = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;

/** One clean line: no line breaks, control or direction-changing characters, wrapping quotes or closing full stop. */
function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const line = value
    .slice(0, 2000)
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .replace(/^(["'`])(.*)\1$/, '$2')
    .replace(/(?<!\.)\.$|…$|\.{3}$/, '')
    .trim();
  if (!/[\p{L}\p{N}]/u.test(line)) return null;
  const chars = [...line];
  return line.length <= STEP_LINE_MAX ? line : `${cut(chars, STEP_LINE_MAX - 1).trimEnd()}…`;
}

/** As many whole characters as fit in `max` UTF-16 units: an emoji is never cut in half. */
function cut(chars: string[], max: number): string {
  let out = '';
  for (const c of chars) {
    if (out.length + c.length > max) break;
    out += c;
  }
  return out;
}

/** The model's description of a step, as one line of at most 120 characters; null when it gave none. */
export function stepLine(call: { name: string; input: unknown }): string | null {
  const input = fields(call.input);
  if (!input) return null;
  const own = Object.hasOwn(OWN_STEP_FIELDS, call.name) ? OWN_STEP_FIELDS[call.name] : undefined;
  return clean(input[STEP_FIELD]) ?? (own ? clean(input[own]) : null);
}

/** The input without the added field: what the tool gets, and what a view of the raw input shows. */
export function withoutStepField<T>(input: T): T {
  const all = fields(input);
  if (!all || !Object.hasOwn(all, STEP_FIELD)) return input;
  const { [STEP_FIELD]: _, ...rest } = all;
  return rest as T;
}

/** The input without any description of the step, a tool's own included: only what the call does. An Agent's stays, as it names the task. */
export function bareStepInput(call: { name: string; input: unknown }): unknown {
  const input = withoutStepField(call.input);
  const all = fields(input);
  const own = call.name !== 'Agent' && Object.hasOwn(OWN_STEP_FIELDS, call.name) ? OWN_STEP_FIELDS[call.name] : undefined;
  if (!all || !own || !Object.hasOwn(all, own)) return input;
  const { [own]: _, ...rest } = all;
  return rest;
}
