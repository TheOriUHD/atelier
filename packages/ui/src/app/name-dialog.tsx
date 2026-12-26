import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogContent, DialogFooter, TextField, toast } from '../components/ui/index.ts';
import { describeError } from '../lib/rpc.ts';

export interface NameDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  /** A line under the title. */
  description?: string | undefined;
  label: string;
  confirm: string;
  initial?: string;
  maxLength?: number;
  onSubmit(name: string): Promise<void>;
}

/** A dialog that asks for one name (a new group, a chat's or group's new name) and hands it to `onSubmit`. */
export function NameDialog({ open, onOpenChange, title, description, ...form }: NameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} {...(description ? { description } : {})}>
        {/* Mounted only while open, so every opening starts from the name as it is now. */}
        <NameForm {...form} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function NameForm({ label, confirm, initial = '', maxLength = 80, onSubmit, onDone }: Pick<NameDialogProps, 'label' | 'confirm' | 'initial' | 'maxLength' | 'onSubmit'> & { onDone(): void }) {
  const [first] = useState(initial);
  const [name, setName] = useState(first);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // The old name is selected, so typing replaces it.
  useEffect(() => field.current?.select(), []);
  const save = async () => {
    const next = name.trim();
    if (!next || saving) return;
    if (next === first) return onDone();
    setSaving(true);
    try {
      await onSubmit(next);
      onDone();
    } catch (e) {
      toast.error(describeError(e).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <TextField ref={field} aria-label={label} value={name} maxLength={maxLength} autoFocus onChange={(e) => setName(e.target.value)} />
      <DialogFooter>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" loading={saving} disabled={!name.trim()}>
          {confirm}
        </Button>
      </DialogFooter>
    </form>
  );
}
