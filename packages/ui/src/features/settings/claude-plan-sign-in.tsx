import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_BASE_URLS, PROVIDER_LABELS, type ClaudeCodeStatus, type ProviderConfig } from '@atelier/protocol';
import { Button, DialogClose, Spinner, TextField, toast } from '../../components/ui/index.ts';
import { openExternal } from '../../lib/platform.ts';
import { keys } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';

/** Claude Plan: whether Claude Code is installed on the backend and this person signed in; watched while either is under way. */
export function useClaudePlanStatus(enabled = true) {
  return useQuery({
    queryKey: keys.claudeCode,
    queryFn: () => rpc().call('claudeCode.status', {}),
    enabled,
    refetchInterval: (query) => (query.state.data?.installing !== undefined || query.state.data?.signingIn ? 1000 : false),
  });
}

export function claudePlanAccount(status: ClaudeCodeStatus | undefined): string {
  const plan = status?.account?.plan;
  const label = plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : '';
  return [status?.account?.email, label && `${label} plan`].filter(Boolean).join(' · ');
}

/**
 * Installing Claude Code and signing in to a Claude plan, wherever it is asked for: the wizard's step, and the row of a
 * person who signs in to a provider their admin added. `onSignedIn` runs once, when the person is signed in.
 */
export function ClaudePlanSetup({ onSignedIn, actions }: { onSignedIn?(): void; actions(primary: React.ReactNode): React.ReactNode }) {
  const qc = useQueryClient();
  const { data } = useClaudePlanStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [pasting, setPasting] = useState(false);
  // "Install and sign in" is one click: the sign-in starts by itself once the download is in.
  const wanted = useRef(false);
  const waiting = useRef(false);
  const told = useRef(false);
  const installed = !!data?.installed;
  const installing = data?.installing !== undefined;
  const signingIn = !!data?.signingIn;
  const signedIn = !!data?.signedIn;
  const refresh = () => qc.invalidateQueries({ queryKey: keys.claudeCode });
  useEffect(() => {
    waiting.current = signingIn;
  }, [signingIn]);

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      qc.setQueryData(keys.claudeCode, await rpc().call('claudeCode.signIn', {}));
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const start = async () => {
    wanted.current = true;
    if (installed) return signIn();
    setBusy(true);
    setError(null);
    try {
      qc.setQueryData(keys.claudeCode, await rpc().call('claudeCode.install', {}));
    } catch (e) {
      wanted.current = false;
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!wanted.current || !installed || installing || signingIn || signedIn) return;
    wanted.current = false;
    void signIn();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- starts once, when the download has finished
  }, [installed, installing, signingIn, signedIn]);
  useEffect(() => {
    if (!signedIn || told.current) return;
    told.current = true;
    onSignedIn?.();
  }, [signedIn, onSignedIn]);
  // Leaving while the sign-in waits ends it.
  useEffect(
    () => () => {
      if (waiting.current) void rpc().call('claudeCode.cancel', {}).then(refresh).catch(() => undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on unmount only
    [],
  );

  const submit = async () => {
    setError(null);
    try {
      await rpc().call('claudeCode.submitCode', { code });
      setCode('');
      await refresh();
    } catch (e) {
      setError(describeError(e).message);
    }
  };

  const url = data?.signingIn?.url;
  const needsCode = signingIn && (data?.perPerson || pasting);
  const problem = error ?? (signedIn ? null : (data?.error ?? null));
  const percent = typeof data?.installing === 'number' ? Math.round(data.installing * 100) : null;
  const primary = signedIn ? null : signingIn ? (
    needsCode ? (
      <Button variant="primary" disabled={!code.trim()} onClick={() => void submit()}>
        Continue
      </Button>
    ) : null
  ) : (
    <Button variant="primary" loading={busy || installing} onClick={() => void start()}>
      {installed ? 'Sign in with Claude' : 'Install and sign in'}
    </Button>
  );
  return (
    <>
      <div aria-live="polite" className="flex flex-col gap-3">
        {installing && (
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-2 text-body text-fg-muted">
              <Spinner />
              Downloading Claude Code{percent !== null ? ` (${percent}%)` : ''}…
            </p>
            {percent !== null && (
              <div role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 overflow-hidden rounded-full bg-fill">
                <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
              </div>
            )}
          </div>
        )}
        {signingIn && !needsCode && (
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-2 text-body text-fg-muted">
              <Spinner />
              Waiting for you to approve the sign-in in your browser…
            </p>
            {url && (
              <button type="button" className="self-start text-footnote text-interactive-text underline-offset-2 hover:underline" onClick={() => { setPasting(true); openExternal(url); }}>
                The browser didn’t open, or it is on another device
              </button>
            )}
          </div>
        )}
        {needsCode && (
          <div className="flex flex-col gap-2">
            <p className="text-body text-fg-secondary">
              {url ? (
                <>
                  Open{' '}
                  <a href={url} target="_blank" rel="noreferrer" className="text-interactive-text underline-offset-2 hover:underline">
                    Claude’s sign-in page
                  </a>
                  , approve, and paste the code it shows:
                </>
              ) : (
                'Starting the sign-in…'
              )}
            </p>
            <TextField aria-label="Code from the sign-in page" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && code.trim() && void submit()} placeholder="Paste the code" autoComplete="off" spellCheck={false} />
          </div>
        )}
        {signedIn && <p className="text-body text-fg-muted">Signed in{claudePlanAccount(data) ? ` (${claudePlanAccount(data)})` : ''}.</p>}
        {problem && (
          <p role="alert" className="text-body text-danger-text">
            {problem}
          </p>
        )}
      </div>
      {actions(primary)}
    </>
  );
}

/**
 * The wizard's step for Claude Plan: Atelier downloads Claude Code, the person signs in on Anthropic's page, and the
 * provider is added when that is done.
 */
export function ClaudePlanSignIn({ onBack, onAdded }: { onBack(): void; onAdded(config: ProviderConfig): void }) {
  const [error, setError] = useState<string | null>(null);
  const adding = useRef(false);
  const add = () => {
    if (adding.current) return;
    adding.current = true;
    rpc()
      .call('providers.save', { id: 'claude-plan', type: 'claude-code', name: PROVIDER_LABELS['claude-code'], baseUrl: DEFAULT_BASE_URLS['claude-code'], headers: {}, enabled: true })
      .then((config) => {
        toast.success(`Added ${config.name}`);
        onAdded(config);
      })
      .catch((e: unknown) => {
        adding.current = false;
        setError(describeError(e).message);
      });
  };
  return (
    <>
      <div className="mb-4 flex flex-col gap-3 text-body text-fg-secondary">
        <p>Use the models in your Claude plan (Pro or Max). Your plan’s own limits apply instead of per-token billing.</p>
        <p className="text-footnote text-fg-muted">
          Atelier downloads Claude Code, Anthropic’s own program, and runs it in the background with Atelier’s tools. You sign in on Anthropic’s page; Atelier never sees your password or
          your sign-in. On a server, each person signs in to their own plan.
        </p>
      </div>
      <ClaudePlanSetup
        onSignedIn={add}
        actions={(primary) => (
          <>
            {error && (
              <p role="alert" className="mt-3 text-body text-danger-text">
                {error}
              </p>
            )}
            <div className="mt-6 flex items-center gap-3">
              <span className="flex-1" />
              <Button variant="ghost" onClick={onBack}>
                Back
              </Button>
              <DialogClose render={<Button />}>Cancel</DialogClose>
              {primary}
            </div>
          </>
        )}
      />
    </>
  );
}
