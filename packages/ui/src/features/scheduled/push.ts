/**
 * Notifications with Atelier's page closed, in a browser: its push service wakes `sw.js`, which shows them. The desktop
 * app shows its own while it runs. Browsers allow this only over HTTPS (or on localhost), and an iPhone only for a page
 * added to the Home Screen.
 */
import { useCallback, useEffect, useState } from 'react';
import { desktop } from '../../lib/platform.ts';
import { rpc } from '../../lib/rpc.ts';

const WORKER = './sw.js';

export type PushState = 'loading' | 'unsupported' | 'home-screen' | 'off' | 'on' | 'blocked';

const capable = () => !desktop && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
const appleTouch = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

let active = false;
/** Whether this browser gets notices pushed, so the open page needn't show them too. */
export const pushActive = () => active;

const bytes = (base64url: string) => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function send(subscription: PushSubscription): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  await rpc().call('push.subscribe', { endpoint: endpoint!, p256dh: keys!.p256dh!, auth: keys!.auth! });
}

async function current(): Promise<PushSubscription | null> {
  return (await (await navigator.serviceWorker.getRegistration(WORKER))?.pushManager.getSubscription()) ?? null;
}

const sameKey = (subscription: PushSubscription, key: string) => {
  const has = subscription.options.applicationServerKey;
  const want = bytes(key);
  return !!has && has.byteLength === want.length && new Uint8Array(has).every((b, i) => b === want[i]);
};

export async function pushState(): Promise<PushState> {
  if (!capable()) return !desktop && window.isSecureContext && appleTouch() && !matchMedia('(display-mode: standalone)').matches ? 'home-screen' : 'unsupported';
  const { key } = await rpc().call('push.key', {});
  if (!key) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const subscription = Notification.permission === 'granted' ? await current() : null;
  if (!subscription || !sameKey(subscription, key)) return 'off';
  // Said again at every start: the server forgets a browser when its sign-in ends.
  await send(subscription);
  active = true;
  return 'on';
}

export async function turnPushOn(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'blocked' : 'off';
  const { key } = await rpc().call('push.key', {});
  if (!key) return 'unsupported';
  await navigator.serviceWorker.register(WORKER);
  const { pushManager } = await navigator.serviceWorker.ready;
  // One made for another server's key has to go first.
  const old = await pushManager.getSubscription();
  if (old && !sameKey(old, key)) await old.unsubscribe();
  await send(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }));
  active = true;
  return 'on';
}

export async function turnPushOff(): Promise<PushState> {
  const subscription = await current();
  active = false;
  if (subscription) {
    await rpc().call('push.unsubscribe', { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
  return 'off';
}

export function usePush() {
  const [state, setState] = useState<PushState>('loading');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    // An older server doesn't know the call.
    void pushState().catch((): PushState => 'unsupported').then((s) => live && setState(s));
    return () => void (live = false);
  }, []);
  const set = useCallback(async (on: boolean) => {
    setError(null);
    try {
      setState(await (on ? turnPushOn() : turnPushOff()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  return { state, error, set };
}
