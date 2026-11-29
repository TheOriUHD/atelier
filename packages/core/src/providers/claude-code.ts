/**
 * "Claude Plan": a person's Claude subscription as a provider, by running Claude Code (claude-code/service.ts). The
 * adapter itself is thin: the service installs the program, signs the person in through Claude Code's own sign-in,
 * and turns a request into a reply. `forUser` gives the adapter of one person: on a server each person signs in to
 * their own plan, and a request runs under the sign-in of whoever the conversation belongs to.
 */
import { anthropicCatalog, anthropicRecommendedEffort, ANTHROPIC_EFFORTS, listedModel } from './catalog.ts';
import type { AdapterDeps, HealthResult, ListedModel, ProviderAdapter, ProviderInstance } from './types.ts';

export function createClaudeCodeAdapter(instance: ProviderInstance, deps: AdapterDeps, userId: string | null = null): ProviderAdapter {
  const service = deps.claudeCode;
  const missing = 'Claude Code cannot run on this backend.';
  if (!service) {
    return {
      type: 'claude-code',
      listModels: async () => [],
      health: async () => ({ ok: false, latencyMs: null, warnings: [], error: missing }),
      async *stream() {
        yield { type: 'finish', reason: 'error', error: { code: 'provider_auth', message: missing, retryable: false } };
      },
    };
  }
  return {
    type: 'claude-code',

    async listModels(signal): Promise<ListedModel[]> {
      const models = await service.listModels(userId, signal);
      return models.map((m) => {
        const catalog = anthropicCatalog(m.id);
        const effort = m.effortLevels.length > 0;
        const recommended = effort ? anthropicRecommendedEffort(m.id) : undefined;
        return listedModel(instance, m.id, {
          displayName: m.displayName,
          // What Claude Code itself reported after a reply, else the catalog, else Anthropic's smallest current window.
          contextLength: m.contextWindow ?? catalog?.contextLength ?? 200_000,
          maxOutput: m.maxOutput ?? catalog?.maxOutput ?? 32_000,
          capabilities: { tools: 'native', vision: true, pdf: true, reasoning: effort ? 'effort' : 'budget', caching: true },
          source: m.contextWindow ? 'detected' : catalog ? 'catalog' : 'default',
          effortLevels: effort ? m.effortLevels : ANTHROPIC_EFFORTS,
          ...(recommended ? { recommendedEffort: recommended } : {}),
          tier: 'full',
        });
      });
    },

    async health(): Promise<HealthResult> {
      const started = Date.now();
      const status = await service.status(userId, true);
      if (!status.installed) return { ok: false, latencyMs: null, warnings: [], error: status.error ?? 'Claude Code is not installed yet.' };
      if (!status.signedIn) return { ok: false, latencyMs: null, warnings: [], error: status.error ?? 'Not signed in to Claude.' };
      return { ok: true, latencyMs: Date.now() - started, warnings: [], ...(status.version ? { version: status.version } : {}) };
    },

    stream: (request) => service.stream(userId, request, deps.readBlob),

    planUsage: async () => service.planUsage(userId),

    forUser: (id) => createClaudeCodeAdapter(instance, deps, id),
  };
}
