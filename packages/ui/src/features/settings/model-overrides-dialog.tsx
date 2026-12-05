import { useState } from 'react';
import { ModelOverride, PROMPT_SIZE_LABELS, type ModelInfo, type PromptSize } from '@atelier/protocol';
import { Button, Dialog, DialogClose, DialogContent, DialogFooter, Field, Select, TextArea, TextField, type SelectOption } from '../../components/ui/index.ts';
import { useSettings } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';

/** Select value for "use what was detected". */
const AUTO = 'auto';

const TOOL_OPTIONS: SelectOption[] = [
  { value: AUTO, label: 'Automatic' },
  { value: 'native', label: 'Native' },
  { value: 'prompted', label: 'Prompted' },
  { value: 'none', label: 'None' },
];
const VISION_OPTIONS: SelectOption[] = [
  { value: AUTO, label: 'Automatic' },
  { value: 'yes', label: 'Supported' },
  { value: 'no', label: 'Not supported' },
];
const TIER_OPTIONS: SelectOption[] = [
  { value: AUTO, label: 'Automatic' },
  { value: 'full', label: 'Full' },
  { value: 'compact', label: 'Compact' },
];

/** One plain line for each prompt size, shown under the control for the size that is chosen. */
const SIZE_HELP: Record<PromptSize | typeof AUTO, string> = {
  [AUTO]: 'Atelier picks the size that fits this model.',
  light: 'The rules only. Saves tokens and leaves room in a small context window.',
  standard: 'The rules, each with its reason.',
  max: 'Standard plus long guides with worked examples, about 15,000 tokens. Worth it where the prompt is cached.',
};
const SIZES = Object.keys(PROMPT_SIZE_LABELS) as PromptSize[];
const isSize = (value: string): value is PromptSize => (SIZES as string[]).includes(value);

/** The size choices for a model: "Automatic" names what the automatic choice gives it. */
function sizeOptions(model: ModelInfo): SelectOption[] {
  const auto = model.promptSizeAuto ? `Automatic (${PROMPT_SIZE_LABELS[model.promptSizeAuto]})` : 'Automatic';
  return [{ value: AUTO, label: auto }, ...SIZES.map((size) => ({ value: size, label: PROMPT_SIZE_LABELS[size] }))];
}

/** The size an override asks for; one that only has the older tier shows as that tier's size. */
function sizeOf(o: ModelOverride): string {
  return o.promptSize ?? (o.promptTier === undefined ? AUTO : o.promptTier === 'compact' ? 'light' : 'standard');
}

const FIELDS = ['contextLength', 'maxOutputTokens', 'temperature', 'toolCalling', 'vision', 'promptTier', 'promptSize', 'systemPrompt'] as const;
type OverrideField = (typeof FIELDS)[number];
type Form = Record<OverrideField, string>;

const NUMBER_ERRORS: Partial<Record<OverrideField, string>> = {
  contextLength: 'Enter a whole number of tokens.',
  maxOutputTokens: 'Enter a whole number of tokens.',
  temperature: 'Enter a number from 0 to 2.',
  systemPrompt: 'Keep it under 20,000 characters.',
};

function toForm(o: ModelOverride): Form {
  return {
    contextLength: o.contextLength?.toString() ?? '',
    maxOutputTokens: o.maxOutputTokens?.toString() ?? '',
    temperature: o.temperature?.toString() ?? '',
    toolCalling: o.toolCalling ?? AUTO,
    vision: o.vision === undefined ? AUTO : o.vision ? 'yes' : 'no',
    promptTier: o.promptTier ?? AUTO,
    promptSize: sizeOf(o),
    systemPrompt: o.systemPrompt ?? '',
  };
}

/**
 * `sized`: the server knows prompt sizes. Then a changed choice writes `promptSize` and clears the older `promptTier`;
 * an untouched one leaves both as they are. An older server only ever gets `promptTier`.
 */
function fromForm(f: Form, current: ModelOverride, sized: boolean): Record<OverrideField, unknown> {
  const num = (text: string) => (text.trim() ? Number(text) : undefined);
  const pick = (value: string) => (value === AUTO ? undefined : value);
  return {
    contextLength: num(f.contextLength),
    maxOutputTokens: num(f.maxOutputTokens),
    temperature: num(f.temperature),
    toolCalling: pick(f.toolCalling),
    vision: f.vision === AUTO ? undefined : f.vision === 'yes',
    promptTier: !sized ? pick(f.promptTier) : f.promptSize === sizeOf(current) ? current.promptTier : undefined,
    promptSize: !sized || f.promptSize === sizeOf(current) ? current.promptSize : pick(f.promptSize),
    systemPrompt: f.systemPrompt.trim() ? f.systemPrompt.trim() : undefined,
  };
}

export interface ModelOverridesDialogProps {
  model: ModelInfo;
  open: boolean;
  onOpenChange(open: boolean): void;
}

/** Overrides what was detected about a model. Each changed field writes (or deletes) its own settings path. */
export function ModelOverridesDialog({ model, open, onOpenChange }: ModelOverridesDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={model.displayName} description="Override what Atelier detected about this model, or give it a system prompt of its own. Empty fields keep the detected value.">
        <OverridesForm model={model} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function OverridesForm({ model, onDone }: { model: ModelInfo; onDone(): void }) {
  const { settings } = useSettings();
  // The fields start from the saved values, so they wait for them.
  if (!settings) return null;
  return <LoadedForm model={model} current={settings.models.overrides[model.ref] ?? {}} onDone={onDone} />;
}

function LoadedForm({ model, current, onDone }: { model: ModelInfo; current: ModelOverride; onDone(): void }) {
  const [form, setForm] = useState(() => toForm(current));
  /** A server before prompt sizes sends none with the model: it keeps the two-way tier control. */
  const sized = model.promptSize !== undefined;
  const [invalid, setInvalid] = useState<ReadonlySet<OverrideField>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const field = (key: OverrideField) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })),
    invalid: invalid.has(key),
  });
  const choose = (key: OverrideField) => ({ value: form[key], onValueChange: (value: string) => setForm((f) => ({ ...f, [key]: value })) });
  /** The detected value as a hint, unless an override hides it. */
  const detected = (key: OverrideField, value: number) => (current[key] === undefined ? String(value) : 'Automatic');

  const save = async () => {
    const parsed = ModelOverride.safeParse(fromForm(form, current, sized));
    if (!parsed.success) return setInvalid(new Set(parsed.error.issues.map((i) => i.path[0] as OverrideField)));
    setInvalid(new Set());
    setSaving(true);
    setError(null);
    try {
      for (const key of FIELDS) {
        const value = parsed.data[key];
        if (value === current[key]) continue;
        const path = ['models', 'overrides', model.ref, key];
        if (value === undefined) await rpc().call('settings.reset', { layer: 'global', path });
        else await rpc().call('settings.set', { layer: 'global', path, value });
      }
      onDone();
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setSaving(false);
    }
  };

  const errorFor = (key: OverrideField) => (invalid.has(key) ? NUMBER_ERRORS[key] : undefined);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid grid-cols-3 gap-x-3 gap-y-4">
        <Field label="Context length" error={errorFor('contextLength')}>
          <TextField inputMode="numeric" placeholder={detected('contextLength', model.contextLength)} {...field('contextLength')} />
        </Field>
        <Field label="Max output" error={errorFor('maxOutputTokens')}>
          <TextField inputMode="numeric" placeholder={detected('maxOutputTokens', model.maxOutput)} {...field('maxOutputTokens')} />
        </Field>
        <Field label="Temperature" error={errorFor('temperature')}>
          <TextField inputMode="decimal" placeholder="Default" {...field('temperature')} />
        </Field>
        <Field label="Tool calling">
          <Select variant="field" options={TOOL_OPTIONS} {...choose('toolCalling')} />
        </Field>
        <Field label="Vision">
          <Select variant="field" options={VISION_OPTIONS} {...choose('vision')} />
        </Field>
        {sized ? (
          <Field label="Prompt size" description={SIZE_HELP[isSize(form.promptSize) ? form.promptSize : AUTO]}>
            <Select variant="field" options={sizeOptions(model)} {...choose('promptSize')} />
          </Field>
        ) : (
          <Field label="Prompt tier">
            <Select variant="field" options={TIER_OPTIONS} {...choose('promptTier')} />
          </Field>
        )}
        <Field
          className="col-span-3"
          label="System prompt"
          description="Added after Atelier's own prompt whenever this model is used, in every mode. Only admins can see it."
          error={errorFor('systemPrompt')}
        >
          <TextArea rows={5} placeholder="For example: Answer in British English." {...field('systemPrompt')} />
        </Field>
      </div>
      <p className="mt-4 text-footnote text-fg-muted">
        Prompted tool calling describes tools in the prompt for models without native support.
        {sized ? ' The prompt size is how much guidance Atelier sends the model with every chat.' : ' The compact prompt tier suits smaller local models.'}
      </p>
      {error && (
        <p role="alert" className="mt-4 text-body text-danger-text">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button />}>Cancel</DialogClose>
        <Button type="submit" variant="primary" loading={saving}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
