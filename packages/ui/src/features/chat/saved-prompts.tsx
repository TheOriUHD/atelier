/** Saved prompts: messages someone sends often, picked with "/" in any message box, saved from a message or in Customize. */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, Pencil, Plus, Trash2 } from 'lucide-react';
import type { SavedPrompt } from '@atelier/protocol';
import { Button, Dialog, DialogContent, DialogFooter, Field, IconButton, TextArea, TextField, toast } from '../../components/ui/index.ts';
import { keys } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { ITEM_ROW_CLASS, ItemTile } from '../settings/item-row.tsx';
import { SettingsSection } from '../settings/setting-row.tsx';

export function useSavedPrompts(enabled = true) {
  // An older server has none; nothing is asked twice for that.
  return useQuery({ queryKey: keys.savedPrompts, queryFn: () => rpc().call('savedPrompts.list', {}), enabled, retry: false, staleTime: 60_000 });
}

/** A first name for a prompt: its first few words. */
export function promptName(text: string): string {
  const words = text.trim().split('\n')[0]!.split(/\s+/);
  let name = '';
  for (const word of words) {
    if (name && `${name} ${word}`.length > 32) break;
    name = name ? `${name} ${word}` : word;
  }
  return name.slice(0, 80).replace(/[.,:;!?…]+$/, '');
}

/** `prompt`: the one to change; `text`: the message a new one is made from. */
export function SavedPromptDialog({ prompt, text = '', open, onOpenChange }: { prompt?: SavedPrompt; text?: string; open: boolean; onOpenChange(open: boolean): void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={prompt ? 'Edit prompt' : 'Save prompt'}>
        <PromptForm {...(prompt ? { prompt } : {})} text={text} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PromptForm({ prompt, text, onDone }: { prompt?: SavedPrompt; text: string; onDone(): void }) {
  const [name, setName] = useState(prompt?.name ?? promptName(text));
  const [body, setBody] = useState(prompt?.text ?? text);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await rpc().call('savedPrompts.save', { ...(prompt ? { id: prompt.id } : {}), name, text: body });
      if (!prompt) toast(`Saved. Type / and “${name.trim()}” to use it.`);
      onDone();
    } catch (error) {
      toast.error(describeError(error).message);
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
      <Field label="Name">
        <TextField value={name} maxLength={80} autoFocus placeholder="What you’ll type after /" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Prompt" className="mt-5">
        <TextArea value={body} maxLength={50_000} rows={7} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <DialogFooter>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" loading={saving} disabled={!name.trim() || !body.trim()}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The message's own button: keeps it for next time. */
export function SavePromptButton({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton icon={Bookmark} label="Save as prompt" size="xs" onClick={() => setOpen(true)} />
      <SavedPromptDialog text={text} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** Customize › Prompts. */
export function SavedPromptsSection() {
  const { data: prompts } = useSavedPrompts();
  const [editing, setEditing] = useState<SavedPrompt | null>(null);
  const [open, setOpen] = useState(false);
  const edit = (prompt: SavedPrompt | null) => {
    setEditing(prompt);
    setOpen(true);
  };
  const remove = (prompt: SavedPrompt) =>
    void rpc()
      .call('savedPrompts.remove', { id: prompt.id })
      .then(() => toast(`Removed “${prompt.name}”`, { action: { label: 'Undo', onClick: () => void rpc().call('savedPrompts.save', { name: prompt.name, text: prompt.text }) } }))
      .catch((e: unknown) => toast.error(describeError(e).message));
  return (
    <SettingsSection
      title="Prompts"
      description="Messages you send often. Type / and a few letters of the name in any message box to put one in, or keep one from the button under a message you sent."
      action={
        <Button size="sm" leadingIcon={Plus} onClick={() => edit(null)}>
          New prompt
        </Button>
      }
    >
      {prompts?.length === 0 && <p className="pb-3 text-body text-fg-muted">No saved prompts yet.</p>}
      {!!prompts?.length && (
        <ul aria-label="Saved prompts">
          {prompts.map((p) => (
            <li key={p.id} className={ITEM_ROW_CLASS}>
              <ItemTile icon={Bookmark} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body text-fg">{p.name}</span>
                <span className="block truncate text-footnote text-fg-muted">{p.text}</span>
              </span>
              <IconButton icon={Pencil} label={`Edit ${p.name}`} onClick={() => edit(p)} />
              <IconButton icon={Trash2} label={`Remove ${p.name}`} onClick={() => remove(p)} />
            </li>
          ))}
        </ul>
      )}
      <SavedPromptDialog {...(editing ? { prompt: editing } : {})} open={open} onOpenChange={setOpen} />
    </SettingsSection>
  );
}
