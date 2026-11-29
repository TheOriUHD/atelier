/**
 * A provider someone shared with this Atelier (sharing/recipient.ts): its models run on the sharer's Atelier, with the
 * sharer's credentials, and the replies come back over the relay's encrypted channel. Nothing here holds a key.
 */
import { listedModel } from './catalog.ts';
import type { AdapterDeps, HealthResult, ListedModel, ProviderAdapter, ProviderInstance } from './types.ts';

export function createSharedAdapter(instance: ProviderInstance, deps: AdapterDeps): ProviderAdapter {
  const link = () => deps.shared?.link(instance.id) ?? Promise.resolve(null);
  const missing = 'This shared provider’s details are missing here. Remove it and redeem a new code.';
  return {
    type: 'shared',

    async listModels(): Promise<ListedModel[]> {
      const l = await link();
      if (!l) return [];
      return (await l.models()).map((m) =>
        listedModel(instance, m.modelId, {
          displayName: m.displayName,
          contextLength: m.contextLength,
          maxOutput: m.maxOutput,
          capabilities: m.capabilities,
          source: 'detected',
          tier: m.tier,
          ...(m.effortLevels ? { effortLevels: m.effortLevels } : {}),
          ...(m.recommendedEffort ? { recommendedEffort: m.recommendedEffort } : {}),
        }),
      );
    },

    async health(): Promise<HealthResult> {
      const l = await link();
      if (!l) return { ok: false, latencyMs: null, warnings: [], error: missing };
      if (l.terms.ended) return { ok: false, latencyMs: null, warnings: [], error: `This share has ended: ${l.terms.ended}` };
      const started = Date.now();
      const models = await l.models(10_000);
      const reached = !!models.length;
      return reached ? { ok: true, latencyMs: Date.now() - started, warnings: [] } : { ok: false, latencyMs: null, warnings: [], error: l.terms.ended ? `This share has ended: ${l.terms.ended}` : 'The sharer’s Atelier is not reachable right now (it may be closed).' };
    },

    async *stream(request) {
      const l = await link();
      if (!l) {
        yield { type: 'finish', reason: 'error', error: { code: 'provider_auth', message: missing, fix: 'settings/providers', retryable: false } };
        return;
      }
      yield* l.stream(request);
    },
  };
}
