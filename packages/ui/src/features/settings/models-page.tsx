import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Calculator, MoreHorizontal, Plus, SlidersHorizontal, Star, Trash2, Wrench } from 'lucide-react';
import { modelRef, RpcError, RpcErrorCode, type ModelInfo, type ModelOverride, type Settings } from '@atelier/protocol';
import {
  Badge,
  Button,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Switch,
  TextField,
  cn,
  toast,
} from '../../components/ui/index.ts';
import { useOpenSettings } from '../../app/navigation.ts';
import { keys, useModels, useProviderStatus, useSetSetting, useSettings } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { formatTokens, providerAway } from '../chat/models.ts';
import { calculationDetail, calculationLabel, describeCalculation, summarizeCalculation } from './models-calculation.ts';
import { ModelOverridesDialog } from './model-overrides-dialog.tsx';
import { isUnavailable, ModelSelect } from './model-select.tsx';
import { settingEntry, type SettingId } from './search-index.ts';
import { SettingRow, SettingsSection } from './setting-row.tsx';
import { useSetting, useWrite } from './use-setting.ts';

type Alias = keyof Settings['models']['aliases'];
const ALIASES: Alias[] = ['opus', 'sonnet', 'haiku', 'fable'];

export function ModelsPage() {
  // The admin's own models on their computers are theirs, not everyone's: they aren't set up here.
  const { data: listed = [] } = useModels();
  const models = useMemo(() => listed.filter((m) => !m.personal), [listed]);
  const { settings } = useSettings();
  const providerNames = useMemo(() => new Map(settings?.providers.map((p) => [p.id, p.name])), [settings?.providers]);
  const groups = useMemo(() => {
    const byProvider = new Map<string, ModelInfo[]>();
    for (const m of models) byProvider.set(m.providerId, [...(byProvider.get(m.providerId) ?? []), m]);
    // A provider that lists no models still gets its block, so a model can be added to it by id.
    for (const p of settings?.providers ?? []) if (p.enabled && !byProvider.has(p.id)) byProvider.set(p.id, []);
    return [...byProvider];
  }, [models, settings?.providers]);
  // A provider that can't be reached now: its models are set aside below, out of the pickers and out of Calculate all,
  // until it answers again. The server marks its models; one that lists none is judged by its last check.
  const { data: statuses } = useProviderStatus();
  const isAway = ([providerId, group]: [string, ModelInfo[]]) => {
    const discovered = group.filter((m) => !m.manual);
    if (discovered.length > 0) return discovered.every(providerAway);
    const status = statuses?.find((s) => s.providerId === providerId);
    const type = settings?.providers.find((p) => p.id === providerId)?.type;
    return !!status && status.checkedAt > 0 && !status.ok && type !== 'chatgpt' && type !== 'copilot' && type !== 'claude-code';
  };
  const reachable = groups.filter((g) => !isAway(g));
  const away = groups.filter(isAway);
  const visible = models.filter((m) => !m.hidden);
  const list = settingEntry('models.list');
  const qc = useQueryClient();
  const [calculating, setCalculating] = useState(false);
  const calculateAll = async () => {
    setCalculating(true);
    try {
      const statuses = await rpc().call('providers.refresh', {});
      const fresh = await rpc().call('models.list', {});
      await qc.invalidateQueries({ queryKey: keys.models });
      await qc.invalidateQueries({ queryKey: keys.providers });
      const offline = statuses.filter((status) => !status.ok).map((status) => providerNames.get(status.providerId) ?? status.providerId);
      const summary = summarizeCalculation(fresh.filter((m) => !m.personal && !providerAway(m)), (settings?.providers ?? []).some((p) => p.enabled && p.vramGiB !== undefined), offline);
      toast[summary.tone](summary.title, { description: summary.description });
    } catch (error) {
      toast.error(describeError(error).message);
    } finally {
      setCalculating(false);
    }
  };

  return (
    <>
      <SettingsSection title="Defaults">
        <ModelSelectRow
          id="models.defaults.chat"
          path={['models', 'defaults', 'chat']}
          unsetLabel="First available model"
          unavailable="This model is no longer available. New chats start with the first available model until you choose another."
          models={visible}
          providerNames={providerNames}
        />
        <ModelSelectRow
          id="models.defaults.small"
          path={['models', 'defaults', 'small']}
          unsetLabel="Same as the chat"
          unavailable="This model is no longer available. Titles, summaries and memory use the chat’s model until you choose another."
          models={visible}
          providerNames={providerNames}
        />
      </SettingsSection>
      <SettingsSection id="models.list" title={list.label} description={list.description} action={<Button size="sm" variant="ghost" leadingIcon={Calculator} loading={calculating} disabled={reachable.length === 0} onClick={() => void calculateAll()}>Calculate all</Button>}>
        {groups.length === 0 ? (
          <EmptyModels />
        ) : (
          reachable.map(([providerId, group]) => (
            <ModelTable key={providerId} providerId={providerId} label={providerNames.get(providerId) ?? providerId} models={group} />
          ))
        )}
        {away.length > 0 && (
          <section aria-label="Unavailable providers" className={reachable.length > 0 ? 'mt-6' : undefined}>
            <h3 className="text-body-strong text-fg">Unavailable</h3>
            <p className="mt-1 mb-3 text-footnote text-fg-muted">
              Atelier can’t reach {away.length === 1 ? 'this provider' : 'these providers'} right now, so nobody is offered {away.length === 1 ? 'its' : 'their'} models. It keeps trying, and they are back by themselves within seconds of the provider answering again.
            </p>
            {away.map(([providerId, group]) => (
              <AwayProvider key={providerId} providerId={providerId} label={providerNames.get(providerId) ?? providerId} models={group} error={statuses?.find((s) => s.providerId === providerId)?.error} />
            ))}
          </section>
        )}
      </SettingsSection>
      <SettingsSection
        title="Aliases"
        description="Agent files written for Claude Code ask for opus, sonnet, haiku or fable. Choose which of your models answers to each name."
      >
        {ALIASES.map((alias) => (
          <ModelSelectRow
            key={alias}
            id={`models.aliases.${alias}`}
            path={['models', 'aliases', alias]}
            unsetLabel="Not set"
            models={visible}
            providerNames={providerNames}
          />
        ))}
      </SettingsSection>
    </>
  );
}

function EmptyModels() {
  const openSettings = useOpenSettings();
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl bg-fill-ghost-hover p-4">
      <p className="text-body text-fg-muted">Models appear here once a provider is connected.</p>
      <Button size="sm" variant="primary" onClick={() => openSettings('providers')}>
        Go to Providers
      </Button>
    </div>
  );
}

/** A system default or alias; `unavailable` is the warning while it points at a model that isn't visible. */
function ModelSelectRow({
  id,
  path,
  unsetLabel,
  unavailable,
  models,
  providerNames,
}: {
  id: SettingId;
  path: string[];
  unsetLabel: string;
  unavailable?: string;
  models: ModelInfo[];
  providerNames: Map<string, string>;
}) {
  const setting = useSetting<string | undefined>(path);
  return (
    <SettingRow id={id} setting={setting} error={unavailable && isUnavailable(setting.value, models) ? unavailable : null}>
      {(label) => <ModelSelect {...label} setting={setting} unsetLabel={unsetLabel} models={models} providerNames={providerNames} />}
    </SettingRow>
  );
}

/** A provider that can't be reached: one line that says why, with its models folded away until someone asks for them. */
function AwayProvider({ providerId, label, models, error }: { providerId: string; label: string; models: ModelInfo[]; error: string | undefined }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      const status = (await rpc().call('providers.refresh', { id: providerId })).find((s) => s.providerId === providerId);
      await qc.invalidateQueries({ queryKey: keys.models });
      await qc.invalidateQueries({ queryKey: keys.providers });
      if (status?.ok) toast.success(`${label} is back`);
      else toast.warning(`${label} still can’t be reached`, { description: status?.error });
    } catch (e) {
      toast.error(describeError(e).message);
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="mb-3 rounded-xl border border-line last:mb-0">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-body-strong text-fg">
            {label}
            <Badge tone="warning">Unreachable</Badge>
          </h4>
          <p className="mt-0.5 text-footnote text-fg-muted">{error ?? 'It didn’t answer the last check.'}</p>
        </div>
        <div className="flex items-center gap-1">
          {models.length > 0 && (
            <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Hide models' : `Show ${models.length === 1 ? 'its model' : `its ${models.length} models`}`}
            </Button>
          )}
          <Button size="sm" variant="secondary" loading={checking} onClick={() => void check()}>
            Check now
          </Button>
        </div>
      </div>
      {open && (
        <div className="border-t border-line-subtle p-4">
          <ModelTable providerId={providerId} label={label} models={models} bare />
        </div>
      )}
    </div>
  );
}

// Narrow screens keep the columns readable and scroll the table sideways.
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_132px_216px_32px_44px_32px] items-center gap-x-3 max-md:min-w-160';

/** How many rows a provider's table starts with, and how many Show more adds. */
const ROWS_STEP = 20;

function ModelTable({ providerId, label, models, bare }: { providerId: string; label: string; models: ModelInfo[]; bare?: boolean }) {
  const { settings } = useSettings();
  const [catalog, setCatalog] = useState(false);
  const [search, setSearch] = useState('');
  // Rows are added below the ones already there, never swapped for others: the page keeps its place while someone reads on.
  const [rows, setRows] = useState(ROWS_STEP);
  const enabled = (model: ModelInfo) => !(settings?.models.overrides[model.ref]?.hidden ?? model.hidden);
  const active = models.filter(enabled);
  const query = search.trim().toLowerCase();
  const matches = (catalog ? models : active).filter((model) => !query || `${model.displayName} ${model.modelId}`.toLowerCase().includes(query));
  const shown = matches.slice(0, rows);
  const left = matches.length - shown.length;
  return (
    <div className={bare ? undefined : 'mb-6 rounded-xl border border-line p-4 last:mb-0'}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-body-strong text-fg">{label}</h3>
          <p className="text-footnote text-fg-muted">{active.length} enabled · {models.length} available</p>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-fill-ghost-hover p-1" role="group" aria-label={`${label} model view`}>
          <Button size="sm" variant={catalog ? 'ghost' : 'secondary'} aria-pressed={!catalog} onClick={() => { setCatalog(false); setRows(ROWS_STEP); }}>Enabled</Button>
          <Button size="sm" variant={catalog ? 'secondary' : 'ghost'} aria-pressed={catalog} onClick={() => { setCatalog(true); setRows(ROWS_STEP); }}>Browse catalog</Button>
        </div>
      </div>
      <TextField aria-label={`Search ${label} models`} placeholder="Search models by name or id…" value={search} onChange={(event) => { setSearch(event.target.value); setRows(ROWS_STEP); }} className="mb-3" />
      {catalog && <p className="mb-3 text-footnote text-fg-muted">Choose which models appear in the picker. This library is shared across this installation.</p>}
      {matches.length === 0 && <div className="py-6 text-center text-body text-fg-muted">{query ? 'No matching models.' : catalog ? 'No models discovered yet.' : 'Your model library is empty. Browse the catalog to enable a model.'}</div>}
      <div role="table" aria-label={label} className="max-md:overflow-x-auto">
        <div role="row" className={cn(COLUMNS, 'h-[34px] border-b border-line-subtle text-footnote text-fg-muted')}>
          <span role="columnheader" className="pl-2">
            {label}
          </span>
          <span role="columnheader" className="text-right">
            Context
          </span>
          <span role="columnheader">Capabilities</span>
          <span role="columnheader" className="sr-only">
            Favorite
          </span>
          <span role="columnheader" className="text-center">
            Visible
          </span>
          <span role="columnheader" className="sr-only">
            Actions
          </span>
        </div>
        {shown.map((m) => (
          <ModelRow key={m.ref} model={m} />
        ))}
      </div>
      {matches.length > ROWS_STEP && (
        <div className="mt-3 flex items-center justify-between gap-3 text-footnote text-fg-muted">
          <span>
            {left > 0 ? `Showing ${shown.length} of ${matches.length}` : `All ${matches.length} shown`}
          </span>
          <div className="flex gap-1">
            {left > 0 && <Button size="sm" variant="ghost" onClick={() => setRows(rows + ROWS_STEP)}>Show {Math.min(ROWS_STEP, left)} more</Button>}
            {left > ROWS_STEP && <Button size="sm" variant="ghost" onClick={() => setRows(matches.length)}>Show all</Button>}
            {left === 0 && <Button size="sm" variant="ghost" onClick={() => setRows(ROWS_STEP)}>Show fewer</Button>}
          </div>
        </div>
      )}
      <AddModelById providerId={providerId} label={label} models={models} />
    </div>
  );
}

/** Lists a model the provider's model list leaves out; the backend fills in default limits for it. */
function AddModelById({ providerId, label, models }: { providerId: string; label: string; models: ModelInfo[] }) {
  const qc = useQueryClient();
  const { mutateAsync } = useSetSetting();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const close = () => {
    setDraft(null);
    setError(null);
  };

  if (draft === null) {
    return (
      <Button size="xs" variant="ghost" leadingIcon={Plus} className="mt-1.5" onClick={() => setDraft('')}>
        Add model by id
      </Button>
    );
  }

  const add = async () => {
    const id = draft.trim();
    if (!id || /\s/.test(id)) return setError('Enter the id the provider uses, without spaces.');
    if (models.some((m) => m.modelId === id)) return setError(`${id} is in the list already.`);
    setSaving(true);
    setError(null);
    try {
      await mutateAsync({ path: ['models', 'overrides', modelRef(providerId, id), 'manual'], value: true });
      await qc.invalidateQueries({ queryKey: keys.models });
      close();
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
      className="mt-2 flex flex-col gap-1.5"
    >
      <div className="flex items-center gap-2">
        <TextField
          autoFocus
          aria-label={`Model id to add to ${label}`}
          placeholder="Model id, e.g. glm-5.3-flash-free"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          invalid={error !== null}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            // Escape leaves the field, not Settings.
            e.stopPropagation();
            close();
          }}
          className="h-7 flex-1 font-mono"
        />
        <Button size="sm" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" type="submit" variant="primary" loading={saving}>
          Add
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-footnote text-danger-text">
          {error}
        </p>
      )}
    </form>
  );
}

/** One override field of a model. The backend applies overrides and republishes `models.changed`. */
function useOverride<K extends keyof ModelOverride>(ref: string, key: K) {
  const setting = useSetting<ModelOverride[K]>(['models', 'overrides', ref, key], { toast: true });
  return {
    value: setting.value,
    set: (value: NonNullable<ModelOverride[K]>) => void setting.set(value),
    clear: () => void setting.clear(),
  };
}

/**
 * Reads one model from its server again and returns it with its calculated context. A server older than
 * `models.calculate` can only ask for all of the provider's models, which is what it does then.
 */
async function calculateModel(ref: string, providerId: string): Promise<ModelInfo | undefined> {
  try {
    return await rpc().call('models.calculate', { ref });
  } catch (error) {
    if (!(error instanceof RpcError && error.code === RpcErrorCode.MethodNotFound)) throw error;
    await rpc().call('providers.refresh', { id: providerId });
    return (await rpc().call('models.list', {})).find((m) => m.ref === ref);
  }
}

const TOOL_LABELS: Record<ModelInfo['capabilities']['tools'], string> = { native: 'Tools', prompted: 'Prompted tools', none: 'No tools' };

function ModelRow({ model }: { model: ModelInfo }) {
  const displayName = useOverride(model.ref, 'displayName');
  const hidden = useOverride(model.ref, 'hidden');
  const favorite = useOverride(model.ref, 'favorite');
  const context = useOverride(model.ref, 'contextLength');
  const { settings } = useSettings();
  const memoryBudget = settings?.providers.find((provider) => provider.id === model.providerId)?.vramGiB;
  const [editing, setEditing] = useState(false);
  const qc = useQueryClient();
  const { run } = useWrite({ toast: true });
  // Overrides from the (optimistically updated) settings win until `models.list` catches up.
  const name = displayName.value ?? model.displayName;
  const isHidden = hidden.value ?? model.hidden;
  const isFavorite = favorite.value ?? model.favorite;
  const caps = model.capabilities;

  const probe = () =>
    toast.promise(rpc().call('models.probeTools', { ref: model.ref }), {
      loading: `Testing tool calling on ${name}…`,
      success: (result) => result.detail,
      error: (e: unknown) => describeError(e).message,
    });

  const providerName = settings?.providers.find((provider) => provider.id === model.providerId)?.name ?? model.providerId;
  const calculate = () => {
    if (memoryBudget === undefined) {
      toast.info(`No memory budget for ${providerName}`, { description: 'Set one in Settings › Admin › Providers and Atelier calculates the context of its models.' });
      return;
    }
    toast.promise(calculateModel(model.ref, model.providerId).then(async (updated) => {
      await qc.invalidateQueries({ queryKey: keys.models });
      return describeCalculation(updated, name);
    }), {
      loading: `Calculating the context of ${name}…`,
      success: (message) => message,
      error: (e: unknown) => describeError(e).message,
    });
  };

  const remove = () =>
    run(async () => {
      await rpc().call('settings.reset', { layer: 'global', path: ['models', 'overrides', model.ref] });
      await qc.invalidateQueries({ queryKey: keys.models });
    });

  return (
    <div role="row" className={cn(COLUMNS, 'min-h-11 border-b border-line-subtle py-1.5 last:border-b-0')}>
      <div role="cell" className={cn('min-w-0', isHidden && 'opacity-60')}>
        <NameField
          name={name}
          label={`Display name for ${model.modelId}`}
          onCommit={(next) => (next ? displayName.set(next) : displayName.clear())}
        />
        {name !== model.modelId && <p className="truncate px-2 font-mono text-caption text-fg-muted">{model.modelId}</p>}
      </div>
      <span role="cell" className="text-right text-body text-fg-secondary tabular-nums">
        {formatTokens(model.calculatedContextLength ?? context.value ?? model.contextLength)}
        {(model.calculation || memoryBudget !== undefined) && (
          <span className="block text-caption text-fg-muted" title={calculationDetail(model, formatTokens(context.value ?? model.contextLength))}>
            {calculationLabel(model)}
          </span>
        )}
      </span>
      <div role="cell" className="flex flex-wrap gap-1">
        <Badge tone={caps.tools === 'prompted' ? 'warning' : 'neutral'}>{TOOL_LABELS[caps.tools]}</Badge>
        {caps.vision && <Badge>Vision</Badge>}
        {caps.reasoning !== 'none' && <Badge>Reasoning</Badge>}
        {model.free && <Badge tone="success">Free</Badge>}
      </div>
      <div role="cell">
        <Button
          iconOnly
          size="sm"
          variant="ghost"
          aria-label={`Favorite ${name}`}
          aria-pressed={isFavorite}
          onClick={() => (isFavorite ? favorite.clear() : favorite.set(true))}
        >
          <Icon icon={Star} className={isFavorite ? 'fill-current text-fg' : 'text-fg-muted'} />
        </Button>
      </div>
      <div role="cell" className="flex justify-center">
        <Switch
          size="sm"
          aria-label={`Show ${name} in the model picker`}
          checked={!isHidden}
          onCheckedChange={(on) => hidden.set(!on)}
        />
      </div>
      <div role="cell">
        <Menu>
          <MenuTrigger render={<IconButton icon={MoreHorizontal} label={`${name} options`} size="sm" />} />
          <MenuContent align="end">
            <MenuItem icon={SlidersHorizontal} onClick={() => setEditing(true)}>
              Edit overrides…
            </MenuItem>
            <MenuItem icon={Calculator} onClick={() => void calculate()}>
              Calculate context
            </MenuItem>
            <MenuItem icon={Wrench} onClick={() => void probe()}>
              Probe tool calling
            </MenuItem>
            {model.manual && (
              <>
                <MenuSeparator />
                <MenuItem icon={Trash2} danger onClick={() => void remove()}>
                  Remove
                </MenuItem>
              </>
            )}
          </MenuContent>
        </Menu>
        <ModelOverridesDialog model={model} open={editing} onOpenChange={setEditing} />
      </div>
    </div>
  );
}

/** Looks like text until focused; commits on blur or Enter. An empty name restores the detected one. */
function NameField({ name, label, onCommit }: { name: string; label: string; onCommit(next: string): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      value={draft ?? name}
      onFocus={() => setDraft(name)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft.trim() !== name) onCommit(draft.trim());
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className={cn(
        'h-7 w-full min-w-0 truncate rounded-md bg-transparent px-2 text-body text-fg outline-none',
        'transition-[background-color,box-shadow] duration-(--at-duration-fast) ease-standard',
        'hover:bg-fill-ghost-hover focus:bg-fill-field focus:inset-ring focus:inset-ring-fill-field-ring focus-visible:shadow-focus',
      )}
    />
  );
}
