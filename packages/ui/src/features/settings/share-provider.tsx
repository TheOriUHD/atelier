/**
 * Sharing a provider with another Atelier (core/src/sharing): the Share dialog that makes a code, the list of shares
 * given out with what each used and a way to end it, and redeeming a code on the other side. The provider's key never
 * leaves this Atelier: requests run here and only replies go back.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Share2, Trash2, X } from 'lucide-react';
import { PLAN_USAGE_TYPES, PROVIDER_LABELS, SHAREABLE_PLAN_TYPES, SHAREABLE_PROVIDER_TYPES, type ProviderConfig, type ProviderShare, type ShareTerms } from '@atelier/protocol';
import { Badge, Button, Checkbox, ConfirmDialog, Dialog, DialogContent, DialogFooter, Field, IconButton, Select, TextField, cn, toast } from '../../components/ui/index.ts';
import { isLocalAddress } from '../../lib/lending.ts';
import { useModels } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { CopyButton } from '../chat/copy-button.tsx';
import { ITEM_ROW_CLASS } from './item-row.tsx';
import { SettingsSection } from './setting-row.tsx';

const SHARES = ['shares'] as const;

/** Whether a provider can be shared: hosted, and paid per use with one's own key. */
export function canShare(config: ProviderConfig): boolean {
  return SHAREABLE_PROVIDER_TYPES.includes(config.type) && !isLocalAddress(config.baseUrl);
}

export function useShares(enabled = true) {
  return useQuery({ queryKey: SHARES, queryFn: () => rpc().call('shares.list', {}), enabled, refetchInterval: 5000 });
}

const DURATIONS = [
  { value: '3600000', label: '1 hour' },
  { value: '86400000', label: '1 day' },
  { value: '604800000', label: '7 days' },
  { value: '2592000000', label: '30 days' },
  { value: 'none', label: 'Until I end it' },
] as const;
type Duration = (typeof DURATIONS)[number]['value'];

const LIMITS = [
  { value: 'none', label: 'No limit' },
  { value: 'tokens', label: 'Tokens' },
  { value: 'spend', label: 'Spend (USD)' },
  { value: 'plan', label: 'Share of the plan' },
] as const;
type LimitKind = (typeof LIMITS)[number]['value'];

const tokens = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));
const dollars = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** What was used against what is allowed, in words. */
export function usageLine(terms: Pick<ShareTerms, 'usedTokens' | 'usedCostUsd' | 'maxTokens' | 'maxCostUsd' | 'maxPlanPercent' | 'endsAt'>): string {
  const used = terms.maxPlanPercent != null
    ? `${tokens(terms.usedTokens)} tokens used, until the plan is ${terms.maxPlanPercent}% used`
    : terms.maxCostUsd !== null ? `${dollars(terms.usedCostUsd)} of ${dollars(terms.maxCostUsd)}` : terms.maxTokens !== null ? `${tokens(terms.usedTokens)} of ${tokens(terms.maxTokens)} tokens` : `${tokens(terms.usedTokens)} tokens used`;
  return [used, terms.endsAt !== null ? `until ${when(terms.endsAt)}` : null].filter(Boolean).join(' · ');
}

/** Share… on a provider's menu: who it is for, which models, how long and how much; then the code. */
export function ShareDialog({ config, open, onOpenChange }: { config: ProviderConfig; open: boolean; onOpenChange(open: boolean): void }) {
  const qc = useQueryClient();
  const { data: allModels } = useModels();
  const models = useMemo(() => (allModels ?? []).filter((m) => m.providerId === config.id && !m.hidden), [allModels, config.id]);
  const [label, setLabel] = useState('');
  const [all, setAll] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [duration, setDuration] = useState<Duration>('86400000');
  const [limit, setLimit] = useState<LimitKind>('none');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ code: string; codeExpiresAt: number } | null>(null);
  const plan = SHAREABLE_PLAN_TYPES.includes(config.type);
  const [accepted, setAccepted] = useState(false);
  const limits = LIMITS.filter((l) => (l.value === 'plan' ? PLAN_USAGE_TYPES.includes(config.type) : l.value === 'spend' ? !plan : true));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!made) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [made]);

  const value = Number(amount.replace(',', '.'));
  const amountOk = limit === 'none' || (Number.isFinite(value) && value > 0 && (limit !== 'plan' || value <= 100));
  const ready = !busy && amountOk && (all || picked.length > 0) && (!plan || accepted);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await rpc().call('shares.create', {
        providerId: config.id,
        label: label.trim(),
        models: all ? null : picked,
        durationMs: duration === 'none' ? null : Number(duration),
        maxTokens: limit === 'tokens' ? Math.round(value * 1000) : null,
        maxCostUsd: limit === 'spend' ? value : null,
        maxPlanPercent: limit === 'plan' ? value : null,
        ...(plan ? { acceptPlanTerms: accepted } : {}),
      });
      setMade({ code: out.code, codeExpiresAt: out.codeExpiresAt });
      void qc.invalidateQueries({ queryKey: SHARES });
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const left = made ? Math.max(0, Math.round((made.codeExpiresAt - now) / 1000)) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Share ${config.name}`} description={made ? undefined : 'Someone redeems the code in their Atelier and can use these models. Your key stays here: their requests run on this Atelier, and you can end it any time.'}>
        {made ? (
          <div className="flex flex-col gap-3">
            <p className="text-body text-fg-secondary">Send this code to {label.trim() || 'them'}. In their Atelier: Settings › Providers › Add provider › Redeem a share code.</p>
            <div className="flex items-start gap-2">
              <code aria-label="Share code" className="min-w-0 flex-1 rounded-lg px-3 py-2 font-mono text-footnote break-all text-fg inset-ring inset-ring-line select-all">
                {made.code}
              </code>
              <CopyButton text={made.code} size="sm" label="Copy code" />
            </div>
            <p className={cn('text-footnote', left > 0 ? 'text-fg-muted' : 'text-danger-text')} aria-live="polite">
              {left > 0 ? `Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} more.` : 'The code has expired unused. Make a new one.'}
            </p>
            <DialogFooter>
              <Button variant="primary" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <Field label="Who is it for">
              <TextField autoFocus value={label} maxLength={100} placeholder="Their name" onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-body text-fg">
                <Checkbox checked={all} onCheckedChange={(v) => setAll(v === true)} />
                All of its models{models.length ? ` (${models.length})` : ''}
              </label>
              {!all && (
                <div aria-label="Models" role="group" className="flex max-h-48 flex-col gap-1.5 overflow-auto rounded-lg p-2 inset-ring inset-ring-line">
                  {models.map((m) => (
                    <label key={m.modelId} className="flex items-center gap-2 text-body text-fg">
                      <Checkbox checked={picked.includes(m.modelId)} onCheckedChange={(v) => setPicked((p) => (v === true ? [...p, m.modelId] : p.filter((x) => x !== m.modelId)))} />
                      <span className="truncate">{m.displayName}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <Field label="Access for">
                <Select aria-label="Access for" options={DURATIONS} value={duration} onValueChange={(v) => setDuration(v)} />
              </Field>
              <Field label="Limit">
                <Select aria-label="Limit" options={limits} value={limit} onValueChange={(v) => setLimit(v)} />
              </Field>
            </div>
            {limit !== 'none' && (
              <Field label={limit === 'tokens' ? 'Thousands of tokens' : limit === 'plan' ? 'Stop once the plan is this many percent used' : 'Most it may spend, in USD'} error={amount && !amountOk ? (limit === 'plan' ? 'Enter a percentage from 1 to 100.' : 'Enter a number above zero.') : undefined}>
                <TextField inputMode="decimal" value={amount} placeholder={limit === 'tokens' ? '500' : limit === 'plan' ? '50' : '5'} onChange={(e) => setAmount(e.target.value)} />
              </Field>
            )}
            {limit === 'spend' && <p className="-mt-2 text-footnote text-fg-muted">Counted with the prices Atelier knows for these models; models without a price are left out.</p>}
            {limit === 'plan' && <p className="-mt-2 text-footnote text-fg-muted">Counts your own use too: at that point their requests stop, so the rest stays yours. With weekly and 5-hour windows, the fuller one counts.</p>}
            {plan && (
              <div role="note" className="flex flex-col gap-2 rounded-lg bg-warning-subtle px-3 py-2.5">
                <p className="text-body text-fg">
                  {PROVIDER_LABELS[config.type]}’s terms make the plan yours alone. Sharing it may break them, and the provider could limit or close your account. Their requests count against your plan’s limits.
                </p>
                <label className="flex items-center gap-2 text-body text-fg">
                  <Checkbox checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} />
                  {'I understand and want to share it'}
                </label>
              </div>
            )}
            {error && (
              <p role="alert" className="text-body text-danger-text">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button variant="primary" leadingIcon={Share2} loading={busy} disabled={!ready} onClick={() => void create()}>
                Make code
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const STATE_LABEL: Record<ProviderShare['state'], string> = { pending: 'Waiting for the code', active: 'Active', ended: 'Ended' };

/** Settings › Providers › Shared with others: every share given out, what it used, and End. */
export function SharesSection() {
  const qc = useQueryClient();
  const { data: shares } = useShares();
  const [ending, setEnding] = useState<ProviderShare | null>(null);
  if (!shares?.length) return null;
  const refresh = () => qc.invalidateQueries({ queryKey: SHARES });
  return (
    <SettingsSection title="Shared with others" description="Providers you shared with another Atelier. Their requests run here with your key; ending a share cuts them off at once.">
      {shares.map((s) => (
        <div key={s.id} className={ITEM_ROW_CLASS}>
          <div className={cn('min-w-0 flex-1', s.state === 'ended' && 'opacity-60')}>
            <div className="flex items-center gap-2">
              <span className="truncate text-body-strong text-fg">{s.label}</span>
              <Badge>{STATE_LABEL[s.state]}</Badge>
              {s.state === 'active' && s.online && <span className="text-footnote text-success-text">Connected</span>}
            </div>
            <p className="truncate text-footnote text-fg-muted">
              {[s.providerName, s.models ? `${s.models.length} ${s.models.length === 1 ? 'model' : 'models'}` : 'all models', s.state === 'ended' ? s.endedReason : usageLine(s), s.requests ? `${s.requests} requests` : null].filter(Boolean).join(' · ')}
            </p>
          </div>
          {s.state === 'ended' ? (
            <IconButton icon={X} label={`Remove ${s.label} from the list`} size="sm" onClick={() => void rpc().call('shares.forget', { id: s.id }).then(refresh)} />
          ) : (
            <Button size="sm" leadingIcon={Trash2} onClick={() => setEnding(s)}>
              End
            </Button>
          )}
        </div>
      ))}
      <ConfirmDialog
        open={!!ending}
        onOpenChange={(open) => !open && setEnding(null)}
        title={`End the share with ${ending?.label ?? ''}?`}
        description="They lose access at once, also to requests that are running. To share again, make a new code."
        confirmLabel="End share"
        onConfirm={async () => {
          if (!ending) return;
          try {
            await rpc().call('shares.revoke', { id: ending.id });
            await refresh();
          } catch (e) {
            toast.error(describeError(e).message);
          }
        }}
      />
    </SettingsSection>
  );
}

/** A provider shared with this Atelier: who shared it and what it allows, for its row. */
export function useReceivedShare(config: ProviderConfig) {
  return useQuery({ queryKey: ['shares', 'received', config.id], queryFn: () => rpc().call('shares.received', { providerId: config.id }), enabled: config.type === 'shared', refetchInterval: 15_000 });
}

/** The wizard's step: paste a share code; the provider is added when the sharer's Atelier accepts it. */
export function RedeemShare({ onBack, onAdded }: { onBack(): void; onAdded(config: ProviderConfig): void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const redeem = async () => {
    setBusy(true);
    setError(null);
    try {
      const config = await rpc().call('shares.redeem', { code: code.trim() });
      toast.success(`Added ${config.name}`);
      onAdded(config);
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="flex flex-col gap-3">
        <p className="text-body text-fg-secondary">Paste the code someone made with Share… in their Atelier. Its models then run on their Atelier, with their key, within the limits they set.</p>
        <Field label="Share code">
          <TextField autoFocus value={code} placeholder="atelier-share:v1.…" autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && code.trim() && void redeem()} />
        </Field>
        {error && (
          <p role="alert" className="text-body text-danger-text">
            {error}
          </p>
        )}
      </div>
      <div className="mt-6 flex items-center gap-3">
        <span className="flex-1" />
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" loading={busy} disabled={!code.trim().startsWith('atelier-share:')} onClick={() => void redeem()}>
          Redeem
        </Button>
      </div>
    </>
  );
}
