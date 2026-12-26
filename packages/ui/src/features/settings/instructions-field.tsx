import { useState } from 'react';
import { create } from 'zustand';
import { Button, TextArea, cn } from '../../components/ui/index.ts';

/** What was typed and not saved, by `draftKey`. */
const useDrafts = create<Record<string, string | undefined>>(() => ({}));
/** Nothing typed outlives a sign-in: the next one may be someone else. */
export const forgetInstructionDrafts = (): void => useDrafts.setState({}, true);

/**
 * Instructions every session reads (the system AGENTS.md, the administrator's instructions): edited as a draft and
 * saved explicitly, with a character count against the backend's limit. `onSave` resolves to false when it failed.
 * An unsaved draft outlives the page: another settings page or closing Settings doesn't throw it away (signing out does).
 */
export function InstructionsField({
  label,
  draftKey,
  saved,
  max,
  disabled = false,
  placeholder,
  monospace = false,
  onSave,
}: {
  label: { 'aria-labelledby': string };
  /** Names the draft, so each of these texts keeps its own. */
  draftKey: string;
  saved: string;
  max: number;
  disabled?: boolean;
  placeholder: string;
  monospace?: boolean;
  onSave(value: string): Promise<boolean>;
}) {
  const draft = useDrafts((s) => s[draftKey]) ?? null;
  const setDraft = (next: string | null) => useDrafts.setState({ [draftKey]: next ?? undefined });
  const [saving, setSaving] = useState(false);
  const value = draft ?? saved;
  const dirty = draft !== null && draft !== saved;
  const tooLong = value.length > max;

  const save = async () => {
    setSaving(true);
    // What was typed while it saved is a draft of its own.
    if ((await onSave(value)) && useDrafts.getState()[draftKey] === value) setDraft(null);
    setSaving(false);
  };

  return (
    <div className="flex flex-col gap-2">
      <TextArea
        {...label}
        value={value}
        onChange={(e) => setDraft(e.target.value)}
        disabled={disabled}
        invalid={tooLong}
        rows={monospace ? 12 : 8}
        spellCheck={!monospace}
        placeholder={placeholder}
        className={cn(monospace && 'font-mono text-code')}
      />
      <div className="flex items-center gap-2">
        <span className={cn('flex-1 text-footnote tabular-nums', tooLong ? 'text-danger-text' : 'text-fg-muted')}>
          {value.length.toLocaleString('en')} / {max.toLocaleString('en')} characters{dirty && ' · Unsaved changes'}
        </span>
        {dirty && (
          <Button variant="ghost" onClick={() => setDraft(null)}>
            Discard
          </Button>
        )}
        <Button variant="primary" disabled={!dirty || tooLong} loading={saving} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}
