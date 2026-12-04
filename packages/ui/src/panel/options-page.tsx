// The extension's settings page (options.html): this browser's connections. The desktop app on this computer needs no
// setting (it finds the extension by itself); an Atelier server is signed in to here, so the browser works for that
// account's sessions with no app running on this computer. See server-sign-in.ts and docs/design/extension-server-link.md.
import '../styles.css';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Field, Switch, TextField, Toaster, TooltipProvider } from '../components/ui/index.ts';
import { BrandMark } from '../components/brand-mark.tsx';
import { extensionApi } from './link.ts';
import {
  browserLabel,
  checkServer,
  defaultDeviceName,
  serverOrigin,
  signInToServer,
  signOutOfServer,
  type HostInfo,
  type ServerSignIn,
  type ServerState,
} from './server-sign-in.ts';

const firefox = /Firefox\//.test(navigator.userAgent);
const platform = firefox ? 'firefox-extension' : 'chrome-extension';
const product = firefox ? 'Atelier for Firefox' : 'Atelier for Chrome';

/** A value of the extension's storage, kept up to date: undefined until read, null when there is none. */
function useStored<T>(area: 'local' | 'session', key: string): T | null | undefined {
  const [value, setValue] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    const api = extensionApi();
    let alive = true;
    void api.storage[area].get(key).then((stored) => alive && setValue((stored[key] ?? null) as T | null));
    api.storage.onChanged.addListener((changes, changed) => {
      if (alive && changed === area && key in changes) setValue((changes[key]!.newValue ?? null) as T | null);
    });
    return () => {
      alive = false;
    };
  }, [area, key]);
  return value;
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-palette bg-raised p-5 inset-ring inset-ring-line-subtle">
      <div className="flex flex-col gap-1">
        <h2 className="text-body-strong text-fg">{title}</h2>
        {description && <p className="text-body text-fg-secondary">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function Dot({ tone }: { tone: 'on' | 'off' | 'wait' }) {
  return <span aria-hidden className={`size-2 shrink-0 rounded-full ${tone === 'on' ? 'bg-success' : tone === 'wait' ? 'bg-warning' : 'bg-fg-muted'}`} />;
}

function serverLine(state: ServerState | null | undefined): { tone: 'on' | 'off' | 'wait'; text: string } {
  switch (state?.state) {
    case 'online':
      return { tone: 'on', text: 'Connected' };
    case 'connecting':
    case undefined:
      return { tone: 'wait', text: 'Connecting…' };
    case 'offline':
      return { tone: 'wait', text: state.problem };
    case 'signedOut':
      return { tone: 'off', text: state.problem };
    default:
      return { tone: 'off', text: 'Not connected' };
  }
}

function SignInForm({ host }: { host: HostInfo | null }) {
  // What the person typed; until then the app's server and a name after its computer (both read after the first render).
  const [typedAddress, setAddress] = useState<string | null>(null);
  const [typedName, setName] = useState<string | null>(null);
  const [os, setOs] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<{ code: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const address = typedAddress ?? host?.server ?? '';
  const name = typedName ?? defaultDeviceName(browserLabel(navigator as never), host, os);

  useEffect(() => {
    let alive = true;
    void extensionApi()
      .runtime.getPlatformInfo()
      .then((info) => alive && setOs(info.os))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => () => stop.current?.abort(), []);

  const signIn = async () => {
    setError(null);
    const origin = serverOrigin(address);
    if (!origin) return setError('Enter the server’s address, like https://atelier.example.com.');
    setBusy(true);
    const controller = new AbortController();
    stop.current = controller;
    try {
      const { url } = await checkServer(origin);
      const signedIn = await signInToServer(url, name.trim() || defaultDeviceName(browserLabel(navigator as never), host, undefined), platform, {
        signal: controller.signal,
        onCode: (code, verifyUrl) => {
          setWaiting({ code, url: verifyUrl });
          void extensionApi().tabs.create({ url: verifyUrl, active: true });
        },
      });
      await extensionApi().storage.local.set({ server: signedIn });
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setWaiting(null);
    }
  };

  if (waiting)
    return (
      <div className="flex flex-col gap-3">
        <p className="text-body text-fg-secondary">
          Approve this browser on the server’s page that just opened (sign in there if it asks). It shows the same code:
        </p>
        <p className="font-mono text-title tracking-wider text-fg">{waiting.code}</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void extensionApi().tabs.create({ url: waiting.url, active: true })}>
            Open the page again
          </Button>
          <Button variant="ghost" onClick={() => stop.current?.abort()}>
            Cancel
          </Button>
        </div>
      </div>
    );

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void signIn();
      }}
    >
      <Field label="Server address" error={error ?? undefined}>
        <TextField value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://atelier.example.com" autoComplete="url" spellCheck={false} autoFocus />
      </Field>
      <Field label="This browser’s name" description="How your account lists it, and how you can ask for it (“do it on my work laptop”).">
        <TextField
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
        />
      </Field>
      <Button type="submit" variant="primary" className="self-start" loading={busy}>
        Sign in
      </Button>
    </form>
  );
}

/** A chat of the server's, written on another device, working in this browser (the worker's `remoteUse`). */
interface RemoteUse {
  session: string;
  title: string;
  tabs: number;
}

function WorkingHere() {
  const using = useStored<RemoteUse[]>('session', 'remoteUse') ?? [];
  if (!using.length) return null;
  const stop = (sessions: string[]) => void extensionApi().storage.session.set({ stopRemote: sessions });
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-surface p-3 inset-ring inset-ring-line-subtle" role="region" aria-label="Working here now">
      <p className="text-body-strong text-fg">Working here now, from your other devices</p>
      <ul className="flex flex-col gap-2">
        {using.map((u) => (
          <li key={u.session} className="flex items-center justify-between gap-3 text-body">
            <span className="min-w-0 truncate text-fg">
              {u.title} <span className="text-fg-muted">· {u.tabs === 1 ? '1 tab' : `${u.tabs} tabs`}</span>
            </span>
            <Button variant="secondary" size="sm" aria-label={`Stop ${u.title}`} onClick={() => stop([u.session])}>
              Stop
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-footnote text-fg-secondary">Stop closes the chat’s tabs here and keeps it out of this browser until it closes.</p>
    </div>
  );
}

function SignedIn({ signIn }: { signIn: ServerSignIn }) {
  const state = useStored<ServerState>('session', 'serverState');
  const line = serverLine(state);
  const [busy, setBusy] = useState(false);
  const update = (change: Partial<ServerSignIn>) => extensionApi().storage.local.set({ server: { ...signIn, ...change } });
  const signOut = async () => {
    setBusy(true);
    // Signed out on the server too when it can be reached; forgotten here either way.
    await signOutOfServer(signIn, platform).catch(() => undefined);
    await extensionApi().storage.local.set({ server: null });
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-body">
        <dt className="text-fg-muted">Server</dt>
        <dd className="truncate text-fg">{signIn.url}</dd>
        {signIn.user && (
          <>
            <dt className="text-fg-muted">Account</dt>
            <dd className="text-fg">{signIn.user}</dd>
          </>
        )}
        <dt className="text-fg-muted">Listed as</dt>
        <dd className="text-fg">{signIn.name}</dd>
        <dt className="text-fg-muted">Status</dt>
        <dd className="flex items-center gap-2 text-fg">
          <Dot tone={line.tone} />
          {line.text}
        </dd>
      </dl>
      <WorkingHere />
      <div className="flex items-start justify-between gap-4">
        <span className="flex flex-col gap-1">
          <span id="remote-label" className="text-body font-medium text-fg">
            Let your sessions on other devices use this browser
          </span>
          <span className="text-footnote text-fg-secondary">
            An Atelier session you write from your phone or another computer can do web tasks here, in tabs of its own (orange, named after the chat). Off: only chats in this browser’s side
            panel use it.
          </span>
        </span>
        <Switch aria-labelledby="remote-label" checked={signIn.remote} onCheckedChange={(remote) => void update({ remote })} />
      </div>
      <Button variant="secondary" className="self-start" loading={busy} onClick={() => void signOut()}>
        Sign out
      </Button>
    </div>
  );
}

function OptionsPage() {
  const signIn = useStored<ServerSignIn | null>('local', 'server');
  const host = useStored<HostInfo>('local', 'host') ?? null;
  const app = useStored<{ connected: boolean }>('session', 'appState');
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 px-6 py-10">
      <header className="flex items-center gap-3">
        <BrandMark className="size-8" />
        <h1 className="text-title font-semibold">{product}</h1>
      </header>
      <Section
        title="The Atelier app on this computer"
        description="Found by itself: with the app open, its sessions work in this browser and the side panel chats there. Nothing to set up."
      >
        <p className="flex items-center gap-2 text-body text-fg">
          <Dot tone={app?.connected ? 'on' : 'off'} />
          {app?.connected ? `Connected${host?.computer ? ` (${host.computer})` : ''}` : 'Not running, or not installed on this computer'}
        </p>
      </Section>
      <Section
        title="An Atelier server"
        description="Sign this browser in to your account on a server: it becomes one of your devices there, and works for that server’s sessions with no app running on this computer. You can remove it from Settings › Account on the server."
      >
        {signIn === undefined ? null : signIn ? <SignedIn signIn={signIn} /> : <SignInForm host={host} />}
      </Section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <OptionsPage />
      <Toaster />
    </TooltipProvider>
  </StrictMode>,
);
