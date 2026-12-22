import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@atelier/protocol';
import { dotWords } from './session-dot.ts';
import type { Paint } from './style.ts';

const paint = { fg: (color: string, text: string) => `<${color}>${text}` } as unknown as Paint;
const s = (raw: object) => ({ id: 's', status: 'idle', ...raw }) as SessionSummary;

describe('a session’s dot in the terminal', () => {
  it('has the colours and words of the other apps', () => {
    expect(dotWords(s({}), paint)).toBe('');
    expect(dotWords(s({ status: 'running' }), paint, '  ')).toBe('  <muted>● running');
    expect(dotWords(s({ finishedUnseen: true }), paint)).toBe('<info>● finished');
    expect(dotWords(s({ finishedUnseen: true, finishedAsking: true }), paint)).toBe('<warn>● needs your attention');
    expect(dotWords(s({ finishedUnseen: true }), paint, '', true)).toBe('');
  });
});
