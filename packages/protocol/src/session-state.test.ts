import { describe, expect, it } from 'vitest';
import type { SessionSummary } from './domain.ts';
import { nextSession, sessionDot, urgentDot } from './session-state.ts';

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
  it('says that an error stopped it, until it was opened and while it is open', () => {
    expect(sessionDot(s({ status: 'error', finishedUnseen: true }))).toBe('failed');
    expect(sessionDot(s({ status: 'error' }), true)).toBe('failed');
    expect(sessionDot(s({ status: 'error' }))).toBeNull();
    // Brought back by a reminder.
    expect(sessionDot(s({ status: 'error', finishedUnseen: true, finishedAsking: true }))).toBe('waiting');
    expect(sessionDot(s({ status: 'running', finishedUnseen: true }), true)).toBe('running');
    const list = [s({ id: 'done', finishedUnseen: true, updatedAt: 1 }), s({ id: 'failed', status: 'error', finishedUnseen: true, updatedAt: 2 }), s({ id: 'asks', status: 'waiting', updatedAt: 3 })];
    expect(nextSession(list)?.id).toBe('asks');
    expect(nextSession(list, ['asks'])?.id).toBe('failed');
    expect(nextSession(list, ['asks', 'failed'])?.id).toBe('done');
  });
  it('in co-op, only what is this person’s to answer waits for them', () => {
    expect(sessionDot(s({ status: 'waiting', coop: { role: 'editor', waitingOnYou: false } }))).toBe('running');
    expect(sessionDot(s({ status: 'waiting', coop: { role: 'editor', waitingOnYou: true } }))).toBe('waiting');
    expect(sessionDot(s({ status: 'running', coop: { role: 'host', knocking: [{ id: 'p', name: 'Ben' }] } }))).toBe('waiting');
  });
  it('a tab shows the most urgent of its list', () => {
    expect(urgentDot([s({})])).toBeNull();
    const now = 1_800_000_000_000;
    const ago = (minutes: number) => now - minutes * 60_000;
    expect(urgentDot([s({ status: 'running', updatedAt: now }), s({ finishedUnseen: true, updatedAt: ago(5) })], now)).toBe('finished');
    // Finished days ago and never opened: it doesn't hide that something works now.
    expect(urgentDot([s({ status: 'running', updatedAt: now }), s({ finishedUnseen: true, updatedAt: ago(3000) })], now)).toBe('running');
    expect(urgentDot([s({ finishedUnseen: true, updatedAt: ago(3000) })], now)).toBe('finished');
    expect(urgentDot([s({ finishedUnseen: true }), s({ status: 'waiting' })])).toBe('waiting');
    const failed = (minutes: number) => s({ status: 'error', finishedUnseen: true, updatedAt: ago(minutes) });
    expect(urgentDot([failed(5), s({ finishedUnseen: true, updatedAt: ago(1) }), s({ status: 'running', updatedAt: now })], now)).toBe('failed');
    expect(urgentDot([failed(3000), s({ status: 'running', updatedAt: now })], now)).toBe('running');
  });
});
