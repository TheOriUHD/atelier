/** On the Scheduled page: notifications reach this device only once it was asked. */
import { BellRing } from 'lucide-react';
import { Button, Icon } from '../../components/ui/index.ts';
import { usePush } from './push.ts';

export function PushOffer() {
  const { state, error, set } = usePush();
  if (state !== 'off' && state !== 'blocked' && state !== 'home-screen') return null;
  return (
    <div className="mt-5 flex items-center gap-3 rounded-xl px-3 py-2.5 text-body inset-ring inset-ring-line">
      <Icon icon={BellRing} className="shrink-0 text-fg-secondary" />
      <p className="min-w-0 flex-1 text-fg-secondary">
        {error ??
          (state === 'off'
            ? 'Get notified on this device, also when Atelier is closed.'
            : state === 'blocked'
              ? 'Notifications are blocked for Atelier. Allow them in your browser’s site settings.'
              : 'To get notifications here, add Atelier to your Home Screen (Share, then Add to Home Screen) and open it from there.')}
      </p>
      {state === 'off' && (
        <Button size="sm" onClick={() => void set(true)}>
          Turn on
        </Button>
      )}
    </div>
  );
}
