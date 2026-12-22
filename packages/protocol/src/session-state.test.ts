import { describe, expect, it } from 'vitest';
import type { SessionSummary } from './domain.ts';
import { sessionDot, urgentDot } from './session-state.ts';

const s = (raw: object) => ({ status: 'idle', ...raw }) as SessionSummary;

// The same cases as testADotSaysTheSameAsInTheOtherApps in apps/ios/Tests/ChatTests.swift.
describe('a session’s dot', () => {
  it('needs you, works, or finished while you were elsewhere', () => {
    expect(sessionDot(s({}))).toBeNull();
    expect(sessionDot(s({ status: 'running', finishedUnseen: true }))).toBe('running');
    expect(sessionDot(s({ status: 'waiting' }))).toBe('waiting');
    expect(sessionDot(s({ finishedUnseen: true }))).toBe('finished');
    expect(sessionDot(s({ finishedUnseen: true, finishedAsking: true }))).toBe('waiting');
    expect(sessionDot(s({ finishedUnseen: true, finishedAsking: true }), true)).toBeNull();
  });
  it('in co-op, only what is this person’s to answer waits for them', () => {
    expect(sessionDot(s({ status: 'waiting', coop: { role: 'editor', waitingOnYou: false } }))).toBe('running');
    expect(sessionDot(s({ status: 'waiting', coop: { role: 'editor', waitingOnYou: true } }))).toBe('waiting');
    expect(sessionDot(s({ status: 'running', coop: { role: 'host', knocking: [{ id: 'p', name: 'Ben' }] } }))).toBe('waiting');
  });
  it('a tab shows the most urgent of its list', () => {
    expect(urgentDot([s({})])).toBeNull();
    expect(urgentDot([s({ status: 'running' }), s({ finishedUnseen: true })])).toBe('finished');
    expect(urgentDot([s({ finishedUnseen: true }), s({ status: 'waiting' })])).toBe('waiting');
  });
});
