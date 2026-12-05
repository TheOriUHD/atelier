import { describe, expect, it } from 'vitest';
import { applyOverrides } from './registry.ts';
import { promptSizeFor } from './catalog.ts';

describe('the automatic prompt size', () => {
  const cloud = { type: 'anthropic' as const, tier: 'full' as const, contextLength: 200_000, caching: true };
  it('is Light for the compact tier with a small window, and Standard once the window has room', () => {
    expect(promptSizeFor({ ...cloud, type: 'ollama', modelId: 'qwen3:8b', tier: 'compact', contextLength: 32_768, caching: false })).toBe('light');
    expect(promptSizeFor({ ...cloud, type: 'ollama', modelId: 'qwen4:35b-a3b', tier: 'compact', contextLength: 83_712, caching: false })).toBe('standard');
    expect(promptSizeFor({ ...cloud, type: 'openai-compatible', modelId: 'some-mini', tier: 'compact', contextLength: 128_000 })).toBe('light');
  });
  it('is Max for a cloud frontier model with a large window and prompt caching', () => {
    expect(promptSizeFor({ ...cloud, modelId: 'claude-opus-5-5' })).toBe('max');
    expect(promptSizeFor({ ...cloud, type: 'chatgpt', modelId: 'gpt-6.2-astra', contextLength: 400_000 })).toBe('max');
    expect(promptSizeFor({ ...cloud, type: 'openai-compatible', modelId: 'vendor/gemini-3-pro', contextLength: 1_000_000 })).toBe('max');
  });
  it('stays Standard for a budget line, a small window, no caching, or a local server', () => {
    expect(promptSizeFor({ ...cloud, modelId: 'claude-haiku-5-5' })).toBe('standard');
    expect(promptSizeFor({ ...cloud, type: 'openai', modelId: 'gpt-6-mini' })).toBe('standard');
    expect(promptSizeFor({ ...cloud, modelId: 'claude-opus-5-5', contextLength: 128_000 })).toBe('standard');
    expect(promptSizeFor({ ...cloud, modelId: 'claude-opus-5-5', caching: false })).toBe('standard');
    expect(promptSizeFor({ ...cloud, type: 'ollama', modelId: 'qwen3-max', contextLength: 262_144 })).toBe('standard');
  });
});

describe('a model\'s prompt size with overrides', () => {
  const model = {
    ref: 'anthropic/claude-opus-5-5', providerId: 'anthropic', modelId: 'claude-opus-5-5', displayName: 'Opus', contextLength: 200_000, maxOutput: 32_000,
    capabilities: { tools: 'native' as const, vision: true, pdf: true, reasoning: 'effort' as const, caching: true }, tier: 'full' as const, source: 'catalog' as const,
  };
  it('is the automatic one, with the tier older apps read', () => {
    expect(applyOverrides(model, {}, 'anthropic')).toMatchObject({ promptSize: 'max', promptSizeAuto: 'max', tier: 'full' });
    expect(applyOverrides(model, {}, 'ollama')).toMatchObject({ promptSize: 'standard', tier: 'full' });
  });
  it('follows a chosen size, and the older two-way setting', () => {
    expect(applyOverrides(model, { [model.ref]: { promptSize: 'light' } }, 'anthropic')).toMatchObject({ promptSize: 'light', promptSizeAuto: 'max', tier: 'compact' });
    expect(applyOverrides(model, { [model.ref]: { promptSize: 'standard' } }, 'anthropic')).toMatchObject({ promptSize: 'standard', tier: 'full' });
    expect(applyOverrides(model, { [model.ref]: { promptTier: 'compact' } }, 'anthropic')).toMatchObject({ promptSize: 'light', tier: 'compact' });
    // A small window an admin set by hand takes Max away again.
    expect(applyOverrides(model, { [model.ref]: { contextLength: 64_000 } }, 'anthropic')).toMatchObject({ promptSize: 'standard' });
  });
});
