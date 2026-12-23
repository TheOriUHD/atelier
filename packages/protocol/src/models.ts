import { z } from 'zod';

export const ProviderType = z.enum(['ollama', 'llamacpp', 'basalt', 'radiance', 'anthropic', 'openai', 'openai-compatible', 'chatgpt', 'copilot', 'claude-code', 'shared', 'mistral', 'mistral-vibe']);
export type ProviderType = z.infer<typeof ProviderType>;

/**
 * Provider types Atelier no longer has. A saved provider of one of these is dropped when settings are read (and from
 * the settings file), so it never makes the whole provider list invalid; its models show as unavailable like any
 * removed provider's. `chatgpt-chat` drove chatgpt.com's own chat in a hidden window, until 5 December 2026.
 */
export const RETIRED_PROVIDER_TYPES: readonly string[] = ['chatgpt-chat'];

export const PROVIDER_LABELS: Record<ProviderType, string> = {
  ollama: 'Ollama',
  llamacpp: 'llama.cpp',
  basalt: 'Basalt',
  radiance: 'Radiance',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  'openai-compatible': 'OpenAI-compatible',
  chatgpt: 'ChatGPT Plan',
  copilot: 'GitHub Copilot',
  'claude-code': 'Claude Plan',
  shared: 'Shared with you',
  mistral: 'Mistral',
  'mistral-vibe': 'Mistral Vibe',
};

export function chatGptPlanLabel(plan: string): string {
  const key = plan.toLowerCase();
  if (key === 'prolite' || key === 'pro_lite') return 'Pro 100';
  if (key === 'pro') return 'Pro 200';
  if (key === 'promax' || key === 'pro_max') return 'Pro 500';
  const tier = /^pro[_-]?(100|200|500)$/.exec(key);
  return tier ? `Pro ${tier[1]}` : plan.charAt(0).toUpperCase() + plan.slice(1);
}

export const DEFAULT_BASE_URLS: Record<ProviderType, string> = {
  ollama: 'http://localhost:11434',
  llamacpp: 'http://localhost:8080',
  // llama-server's default port too: detection tells them apart (core providers/local-servers.ts).
  basalt: 'http://localhost:8080',
  radiance: 'http://localhost:8000',
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  'openai-compatible': 'http://localhost:1234/v1',
  chatgpt: 'https://chatgpt.com/backend-api/codex',
  copilot: 'https://api.githubcopilot.com',
  // Not an address Atelier calls: Claude Code is run on the backend's own machine (claude-code/service.ts).
  'claude-code': 'claude-code://local',
  // Not called: its requests go to the sharer's Atelier over the co-op relay (sharing/recipient.ts).
  shared: 'atelier-share://relay',
  mistral: 'https://api.mistral.ai',
  'mistral-vibe': 'https://api.mistral.ai',
};

/** Where a Mistral key is made: the console for one paid per token, Le Chat's Code › Vibe CLI for a plan's Vibe key. */
export const MISTRAL_KEY_URL = 'https://console.mistral.ai/api-keys';
export const MISTRAL_VIBE_KEY_URL = 'https://chat.mistral.ai/code/extensions';

/** Provider ids never contain "/", so a model ref splits unambiguously on the first slash. */
export const ProviderId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'lowercase letters, digits and dashes');

const ID = /^u-[a-z0-9]{10}$/;
/**
 * `u-` and ten lowercase letters or digits: a person's own provider, text or image. An admin provider never has an id of
 * this shape (`providers.save` and `imageProviders.save` refuse it).
 */
export const PersonalProviderId = z.string().regex(ID, 'u- and ten lowercase letters or digits');
export const isPersonalProviderId = (id: string): boolean => ID.test(id);

/** A new personal provider's id, made where it is added: the desktop lends its address under this id before the server tests it. */
export function newPersonalProviderId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return `u-${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => alphabet[b % alphabet.length]).join('')}`;
}

export function modelRef(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`;
}

export function parseModelRef(ref: string): { providerId: string; modelId: string } | null {
  const i = ref.indexOf('/');
  if (i <= 0 || i === ref.length - 1) return null;
  return { providerId: ref.slice(0, i), modelId: ref.slice(i + 1) };
}

export const ToolSupport = z.enum(['native', 'prompted', 'none']);
export type ToolSupport = z.infer<typeof ToolSupport>;
export const ReasoningSupport = z.enum(['none', 'toggle', 'effort', 'budget']);
export type ReasoningSupport = z.infer<typeof ReasoningSupport>;
export const PromptTier = z.enum(['full', 'compact']);
export type PromptTier = z.infer<typeof PromptTier>;
/**
 * How much system prompt a model gets. `light` is the compact tier (small and local models: the rules only, prompt and
 * tools within one small budget), `standard` the full tier, `max` the full tier plus the long playbooks (frontier
 * models with a large window and prompt caching). `tier` stays what older apps and servers read: `compact` for light,
 * `full` for the other two.
 */
export const PromptSize = z.enum(['light', 'standard', 'max']);
export type PromptSize = z.infer<typeof PromptSize>;
export const PROMPT_SIZE_LABELS: Record<PromptSize, string> = { light: 'Light', standard: 'Standard', max: 'Max' };
/** The tier a size is built on. */
export const tierOfSize = (size: PromptSize): PromptTier => (size === 'light' ? 'compact' : 'full');

export const Capabilities = z.object({
  tools: ToolSupport,
  vision: z.boolean(),
  pdf: z.boolean(),
  reasoning: ReasoningSupport,
  caching: z.boolean(),
});
export type Capabilities = z.infer<typeof Capabilities>;

/**
 * Reasoning depth, lowest first. `xhigh` is "Extra". `ultracode` (Code only) runs at the model's highest level and has
 * the model orchestrate sub-agents and have their results checked (packages/core/src/agent/chat-service.ts).
 */
export const Effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode']);
export type Effort = z.infer<typeof Effort>;

export const ModelInfo = z.object({
  /** `providerId/modelId` */
  ref: z.string(),
  providerId: z.string(),
  modelId: z.string(),
  displayName: z.string(),
  contextLength: z.number().int().positive(),
  maxOutput: z.number().int().positive(),
  /** Cached discovery inputs keep memory estimates available while a provider is offline. */
  contextEstimate: z.object({
    modelBytes: z.number().positive(),
    /** The part of `modelBytes` the server keeps in system memory (a lookup table), which takes none of the memory budget. */
    hostBytes: z.number().positive().optional(),
    metadata: z.object({
      trainedContext: z.number().positive(),
      layers: z.number().positive(),
      kvHeads: z.number().positive(),
      keyLength: z.number().positive(),
      valueLength: z.number().positive(),
      /** Sliding-window layers, per-layer head counts and recurrent state, for architectures that have them (gemma4, lfm2, nemotron_h). */
      kvBytesPerToken: z.number().positive().optional(),
      window: z.object({ size: z.number().positive(), kvBytesPerToken: z.number().positive() }).optional(),
      stateBytes: z.number().positive().optional(),
    }),
  }).optional(),
  /** Why discovery could not gather what a memory budget needs to size this model's context (`calculation` says it in words). */
  contextUnsized: z.object({ reason: z.enum(['architecture', 'size', 'metadata']), architecture: z.string().optional() }).optional(),
  calculatedContextLength: z.number().int().positive().optional(),
  /**
   * Where the memory budget's context calculation stands for this model, set only where its provider has a budget:
   * `calculated`, `too-large` (the weights leave too little of the budget for a usable context), `unsupported` (its
   * architecture's metadata can't be read), `unknown-size` (the server didn't say how large the weights are),
   * `not-applicable` (a provider kind that sets its own context) or `pending` (not discovered since the budget was set).
   * `detail` is one plain sentence for the person.
   */
  calculation: z
    .object({ state: z.enum(['calculated', 'too-large', 'unsupported', 'unknown-size', 'not-applicable', 'pending']), detail: z.string().optional() })
    .optional(),
  capabilities: Capabilities,
  tier: PromptTier,
  /** The prompt size in use (chosen automatically unless overridden); absent from servers before 0.10.17, where it is `tier`'s. */
  promptSize: PromptSize.optional(),
  /** What the automatic choice gives this model, for the settings' "Automatic (…)" label. */
  promptSizeAuto: PromptSize.optional(),
  /** Where the capability data came from. */
  source: z.enum(['detected', 'catalog', 'default', 'override']),
  /** Effort levels the model accepts, when reasoning is 'effort'. */
  effortLevels: z.array(z.string()).optional(),
  /** The level the effort control starts at and marks "Recommended", per mode; Medium where unset. */
  recommendedEffort: z.object({ chat: Effort, work: Effort, code: Effort }).optional(),
  /**
   * Stops a provider fixes for the effort control: exactly these, lowest first, each with its
   * own name, help and warning. They replace the usual Low to Max scale, and Ultracode is not offered. `effort` is the
   * level the stop stands for, which is what the session stores. `featured` draws the stop like Ultracode (the violet
   * name and the charged field across the slider) while it is chosen; it is only a look, and only the last stop has it.
   */
  effortStops: z
    .array(z.object({ effort: Effort.exclude(['ultracode']), label: z.string(), help: z.string().optional(), warning: z.string().optional(), featured: z.boolean().optional() }))
    .optional(),
  /** The provider charges nothing for it (OpenRouter's free models, which have a daily request limit instead). */
  free: z.boolean().optional(),
  hidden: z.boolean(),
  favorite: z.boolean(),
  order: z.number(),
  /** Added by id and not reported by its provider, so Settings › Admin › Models can remove it. */
  manual: z.boolean().optional(),
  /** Sampling temperature set in Settings › Admin › Models; adapters omit it where the API disallows it. */
  temperature: z.number().min(0).max(2).optional(),
  /** A personal provider's model (personal-providers.ts): it runs on this computer of its owner's, the only one who sees it. */
  personal: z
    .object({
      deviceId: z.string(),
      deviceName: z.string(),
      /** Runs on a phone: only that phone lists it and starts turns on it, whatever else the person is signed in on. */
      exclusive: z.boolean().optional(),
    })
    .optional(),
  /** False while a personal model's computer isn't connected or doesn't lend it: listed, but it can't answer. */
  available: z.boolean().optional(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

/**
 * A subscription's allowance as its provider reports it (Mistral Vibe's monthly allowance): the share used, which goes
 * past 100 when usage beyond it is charged, and when it starts again.
 */
export const PlanUsage = z.object({
  usedPercent: z.number().nonnegative(),
  resetsAt: z.number().nullable(),
  plan: z.string().optional(),
  /** Usage past the allowance is charged (Mistral's pay-as-you-go) instead of waiting for the next period. */
  overage: z.boolean().optional(),
});
export type PlanUsage = z.infer<typeof PlanUsage>;

/**
 * Claude Plan (the person's Claude subscription, by running Claude Code): whether the program is installed on the
 * backend's machine and whether this person is signed in. `installing` is the share of the download done (null while
 * its size is unknown). `signingIn.url` is the page to open where Claude Code could not open a browser itself (a
 * server): the page shows a code to paste back.
 */
export const ClaudeCodeStatus = z.object({
  installed: z.boolean(),
  version: z.string().optional(),
  installing: z.number().nullable().optional(),
  signedIn: z.boolean(),
  account: z.object({ email: z.string().optional(), plan: z.string().optional() }).optional(),
  signingIn: z.object({ url: z.string().optional() }).optional(),
  error: z.string().optional(),
  /** A server: each person signs in to their own plan, and the code from the sign-in page is pasted here. */
  perPerson: z.boolean(),
});
export type ClaudeCodeStatus = z.infer<typeof ClaudeCodeStatus>;

/**
 * Provider kinds that can be shared with another Atelier: hosted ones paid per use with one's own key, and the plans
 * whose sharing the sharer accepts the risk of (`SHAREABLE_PLAN_TYPES`). Never Claude Plan: Atelier may run Claude
 * Code only with each person signed in to their own plan.
 */
export const SHAREABLE_PROVIDER_TYPES: readonly ProviderType[] = ['anthropic', 'openai', 'openai-compatible', 'mistral', 'chatgpt', 'copilot', 'mistral-vibe'];
/** Subscriptions among them: their terms make the plan its subscriber's, so sharing one needs the sharer's explicit yes. */
export const SHAREABLE_PLAN_TYPES: readonly ProviderType[] = ['chatgpt', 'copilot', 'mistral-vibe'];
/** Plans that report how much of their allowance is used, so a share can stop at a share of it. */
export const PLAN_USAGE_TYPES: readonly ProviderType[] = ['chatgpt', 'mistral-vibe'];

/** A provider shared with another Atelier (core/src/sharing): what it allows and what was used. */
export const ShareTerms = z.object({
  sharer: z.string(),
  provider: z.string(),
  endsAt: z.number().nullable(),
  maxTokens: z.number().nullable(),
  maxCostUsd: z.number().nullable(),
  /** A plan: requests stop once its allowance is this many percent used (by anyone). */
  maxPlanPercent: z.number().nullable().optional(),
  usedTokens: z.number(),
  usedCostUsd: z.number(),
});
export type ShareTerms = z.infer<typeof ShareTerms>;

/** A share this Atelier gave out, as its settings list it (no relay token, keys or code). */
export const ProviderShare = z.object({
  id: z.string(),
  providerId: z.string(),
  providerName: z.string(),
  label: z.string(),
  models: z.array(z.string()).nullable(),
  createdAt: z.number(),
  codeExpiresAt: z.number(),
  endsAt: z.number().nullable(),
  maxTokens: z.number().nullable(),
  maxCostUsd: z.number().nullable(),
  maxPlanPercent: z.number().nullable().optional(),
  usedTokens: z.number(),
  usedCostUsd: z.number(),
  requests: z.number(),
  lastUsedAt: z.number().nullable(),
  state: z.enum(['pending', 'active', 'ended']),
  endedReason: z.string().optional(),
  endedAt: z.number().optional(),
  recipientName: z.string().optional(),
  /** The recipient's Atelier is connected now. */
  online: z.boolean(),
});
export type ProviderShare = z.infer<typeof ProviderShare>;

export const ProviderStatus = z.object({
  providerId: z.string(),
  ok: z.boolean(),
  latencyMs: z.number().nullable(),
  version: z.string().optional(),
  modelCount: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
  error: z.string().optional(),
  checkedAt: z.number(),
  /** The server's queue as Atelier runs it: requests at once, and models at once (null: no limit). */
  queue: z.object({ parallel: z.number().int().positive(), modelsAtOnce: z.number().int().positive().nullable() }).optional(),
});
export type ProviderStatus = z.infer<typeof ProviderStatus>;
