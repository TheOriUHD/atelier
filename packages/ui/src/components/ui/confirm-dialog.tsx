import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Button } from './button.tsx';
import { cn } from './cn.ts';
import { dialogBackdropClass, dialogPopupClass } from './styles.ts';
import { toast } from './toaster.tsx';

/** An action still running after this may be left alone: it goes on by itself (a server that is away can take long). */
const SLOW_MS = 4_000;

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** Label of the destructive action (default "Delete"). */
  confirmLabel?: string;
  /** `primary` for an action that destroys nothing, asked about because something else is going on. */
  tone?: 'danger' | 'primary';
  cancelLabel?: string;
  /** A second way to go on, beside the main one (a secondary button before it); the dialog closes when it is done. */
  alternative?: { label: string; onClick: () => void | Promise<void> };
  /**
   * Runs the action. A returned promise keeps the dialog open with a spinner on the
   * confirm button; the dialog closes when it resolves, and stays open and says why if it rejects.
   */
  onConfirm: () => void | Promise<void>;
  className?: string;
}

/** Confirmation, destructive unless `tone` says otherwise (400 wide, pad 20). Focus starts on the confirm button. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  tone = 'danger',
  alternative,
  onConfirm,
  className,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const shown = useRef(open);
  useEffect(() => void (shown.current = open), [open]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [pending]);
  const held = pending && !slow;

  const confirm = async (run: () => void | Promise<void> = onConfirm) => {
    setPending(true);
    setError(null);
    try {
      await run();
      onOpenChange(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Something went wrong.';
      if (shown.current) setError(message);
      else toast.error(message);
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (held) return;
        // The next question starts without this one's failure.
        setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={dialogBackdropClass} />
        <AlertDialog.Popup
          initialFocus={confirmRef}
          style={{ width: 400 }}
          className={cn(dialogPopupClass, 'p-5', className)}
        >
          <AlertDialog.Title className="text-section-heading text-fg">{title}</AlertDialog.Title>
          {description != null && (
            <AlertDialog.Description className="mt-1 text-body text-fg-secondary">
              {description}
            </AlertDialog.Description>
          )}
          {error && (
            <p role="alert" className="mt-3 text-body text-danger-text">
              {error}
            </p>
          )}
          {pending && slow && (
            <p role="status" className="mt-3 text-body text-fg-muted">
              This takes longer than usual. You can close this: it goes on by itself.
            </p>
          )}
          <div className="mt-4 flex items-center justify-end gap-2">
            <AlertDialog.Close disabled={held} render={<Button variant="secondary" />}>
              {pending && slow ? 'Close' : cancelLabel}
            </AlertDialog.Close>
            {alternative && (
              <Button variant="secondary" disabled={pending} onClick={() => void confirm(alternative.onClick)}>
                {alternative.label}
              </Button>
            )}
            <Button ref={confirmRef} variant={tone} loading={pending} onClick={() => void confirm()}>
              {confirmLabel}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
