import { useRef, useState, type ReactNode } from 'react';
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Button } from './button.tsx';
import { cn } from './cn.ts';
import { dialogBackdropClass, dialogPopupClass } from './styles.ts';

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
   * confirm button; the dialog closes when it resolves and stays open if it rejects.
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
  const confirmRef = useRef<HTMLButtonElement>(null);

  const confirm = async (run: () => void | Promise<void> = onConfirm) => {
    setPending(true);
    try {
      await run();
      onOpenChange(false);
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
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
          <div className="mt-4 flex items-center justify-end gap-2">
            <AlertDialog.Close disabled={pending} render={<Button variant="secondary" />}>
              {cancelLabel}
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
