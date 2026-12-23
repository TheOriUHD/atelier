import { createChatGptAdapter } from './chatgpt.ts';
import { createCopilotAdapter } from './copilot.ts';
import { createClaudeCodeAdapter } from './claude-code.ts';
import { createSharedAdapter } from './shared.ts';
import { createAnthropicAdapter } from './anthropic.ts';
import { createBasaltAdapter } from './basalt.ts';
import { createRadianceAdapter } from './radiance.ts';
import { createLlamaCppAdapter } from './llamacpp.ts';
import { createMistralAdapter } from './mistral.ts';
import { createOllamaAdapter } from './ollama.ts';
import { createOpenAICompatibleAdapter } from './openai-compatible.ts';
import { createOpenAIAdapter } from './openai.ts';
import { withImageLimits } from './image-limits.ts';
import { BlobOverlay, IMAGE_POLICIES } from './images.ts';
import type { AdapterDeps, ProviderAdapter, ProviderInstance } from './types.ts';

function createBare(instance: ProviderInstance, deps: AdapterDeps): ProviderAdapter {
  switch (instance.type) {
    case 'ollama':
      return createOllamaAdapter(instance, deps);
    case 'llamacpp':
      return createLlamaCppAdapter(instance, deps);
    case 'basalt':
      return createBasaltAdapter(instance, deps);
    case 'radiance':
      return createRadianceAdapter(instance, deps);
    case 'anthropic':
      return createAnthropicAdapter(instance, deps);
    case 'openai':
      return createOpenAIAdapter(instance, deps);
    case 'openai-compatible':
      return createOpenAICompatibleAdapter(instance, deps);
    case 'chatgpt':
      return createChatGptAdapter(instance, deps);
    case 'copilot':
      return createCopilotAdapter(instance, deps);
    case 'claude-code':
      return createClaudeCodeAdapter(instance, deps);
    case 'shared':
      return createSharedAdapter(instance, deps);
    case 'mistral':
    case 'mistral-vibe':
      return createMistralAdapter(instance, deps);
  }
}

/** An adapter whose requests carry only the images its provider takes (providers/images.ts, image-limits.ts). */
export function createAdapter(instance: ProviderInstance, deps: AdapterDeps): ProviderAdapter {
  const overlay = new BlobOverlay(deps.readBlob);
  const inner = createBare(instance, { ...deps, readBlob: overlay.read });
  const limited = withImageLimits(inner, overlay, IMAGE_POLICIES[instance.type], deps.readBlob);
  // One person's adapter of a provider each signs in to themselves keeps the same limits.
  const forUser = inner.forUser;
  return forUser ? { ...limited, forUser: (userId) => withImageLimits(forUser(userId), overlay, IMAGE_POLICIES[instance.type], deps.readBlob) } : limited;
}

export type * from './types.ts';
