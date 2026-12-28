/**
 * The line a model writes with a call to say what the step is for (`step_purpose`, protocol/step-line.ts). It is added
 * to the schemas here, in one place, and taken off before permissions, hooks and the tool see the input. The schema a
 * model reads lists it as required, as models leave an optional one out (Mistral Small on every call, Mistral Large on
 * one in four), but calls are checked against the tool's own schema (`ownSchema`): one without it, or with a value that
 * isn't text, runs all the same.
 */
import { OWN_STEP_FIELDS, STEP_FIELD } from '@atelier/protocol';
import type { JsonSchema } from '../providers/types.ts';
import { isRecord } from '../providers/util.ts';

/** Kept short, as every tool carries it: how to write one is said once, in `fragments/steps.full`. */
const FIELD = { type: 'string', description: 'What you are doing in this step and to what, shown live to the person: 4 to 8 words like "Checking how the cart rounds prices".' };

/** Built-in tools that get the field. The others have a card or a line of their own that says it (a plan, a question, the task list, an image). */
const DESCRIBED: ReadonlySet<string> = new Set(['Read', 'Write', 'Edit', 'Glob', 'Grep', 'BashOutput', 'WebSearch', 'WebFetch', 'ComputerApps', 'OpenApp', 'Screenshot', 'ComputerAction', 'Preview', 'Panes']);

const isConnector = (name: string) => name.startsWith('mcp__');

/** The same schema object for the same input, so validators compiled for it are found again. */
const added = new WeakMap<JsonSchema, JsonSchema>();
const originals = new WeakMap<JsonSchema, JsonSchema>();

/** The schema a call is checked against: the tool's own, without the added field. */
export const ownSchema = (schema: JsonSchema): JsonSchema => originals.get(schema) ?? schema;

/** The schema with the field first (it arrives while a long input is still being written), or as it was when it can't take one. */
function withField(schema: JsonSchema): JsonSchema {
  const known = added.get(schema);
  if (known) return known;
  const properties = schema.properties ?? {};
  // Only plain objects: a connector's union or reference at the top level stays as its server wrote it.
  const plain = schema.type === 'object' && isRecord(properties) && !['anyOf', 'oneOf', 'allOf', 'not', 'if', '$ref', 'maxProperties', 'propertyNames'].some((k) => k in schema);
  if (!plain || STEP_FIELD in properties) return schema;
  const out = { ...schema, properties: { [STEP_FIELD]: FIELD, ...properties }, required: [STEP_FIELD, ...(Array.isArray(schema.required) ? schema.required : [])] };
  added.set(schema, out);
  originals.set(out, schema);
  return out;
}

export function withStepField<T extends { name: string; inputSchema: JsonSchema }>(tool: T): T {
  if (!isConnector(tool.name) && !DESCRIBED.has(tool.name)) return tool;
  const inputSchema = withField(tool.inputSchema);
  return inputSchema === tool.inputSchema ? tool : { ...tool, inputSchema };
}

/** Whether a tool asks for a description of the step, through the added field or one of its own. */
export const describesSteps = (tool: { name: string; inputSchema?: JsonSchema }): boolean => tool.name === 'Bash' || (!!tool.inputSchema && fieldOf(tool.inputSchema) === FIELD);

const fieldOf = (schema: JsonSchema): unknown => (isRecord(schema.properties) ? schema.properties[STEP_FIELD] : undefined);

/**
 * A call's input as the tool takes it: without the added field (also when the model copied the habit from earlier
 * calls to a tool that doesn't ask for it), and without an own description that isn't text. A connector that has a
 * parameter of that very name keeps it.
 */
export function toolInput(tool: { name: string; inputSchema: JsonSchema }, input: unknown): unknown {
  if (!isRecord(input)) return input;
  const own = OWN_STEP_FIELDS[tool.name];
  const theirs = fieldOf(tool.inputSchema);
  const drop = [...(STEP_FIELD in input && (!theirs || theirs === FIELD) ? [STEP_FIELD] : []), ...(own && tool.name !== 'Agent' && own in input && typeof input[own] !== 'string' ? [own] : [])];
  return drop.length ? Object.fromEntries(Object.entries(input).filter(([key]) => !drop.includes(key))) : input;
}
