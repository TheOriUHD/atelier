import { describe, expect, it } from 'vitest';
import { finishedReply } from './transcript.tsx';

describe('finishedReply', () => {
  it('is true once the last reply ended on its own, so the check after it shows no thinking', () => {
    expect(finishedReply([{ role: 'user' }, { role: 'assistant', stopReason: 'end' }])).toBe(true);
  });
  it('is false while a reply streams, stops for tools, or the check sent the model back to work', () => {
    expect(finishedReply([{ role: 'user' }, { role: 'assistant', stopReason: null }])).toBe(false);
    expect(finishedReply([{ role: 'assistant', stopReason: 'tool_use' }, { role: 'tool' }])).toBe(false);
    expect(finishedReply([{ role: 'assistant', stopReason: 'end' }, { role: 'user' }])).toBe(false);
  });
});
