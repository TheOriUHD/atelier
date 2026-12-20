import { describe, expect, it } from 'vitest';
import { artifactVersionOf } from './artifact-card.tsx';

describe('artifactVersionOf', () => {
  it('reads the version a call left from its result', () => {
    expect(artifactVersionOf({ content: [{ type: 'text', text: 'Created artifact "converter" (version 1).' }] })).toBe(1);
    expect(artifactVersionOf({ content: [{ type: 'text', text: 'Updated artifact "converter" (version 5).' }] })).toBe(5);
  });
  it('gives nothing for a result without one', () => {
    expect(artifactVersionOf(undefined)).toBeUndefined();
    expect(artifactVersionOf({ content: [{ type: 'text', text: 'Failed: no such artifact' }] })).toBeUndefined();
  });
});
