import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeepAwake } from './keep-awake.ts';
import { windowsSystemAwake } from './system-awake.ts';

function helper() {
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: { end: vi.fn() }, kill: vi.fn() });
  return child as typeof child & ChildProcess;
}

function setup() {
  let next = 1;
  const power = { start: vi.fn((_type: string) => next++), stop: vi.fn() };
  const started: ReturnType<typeof helper>[] = [];
  const system = windowsSystemAwake(power, () => {
    const child = helper();
    started.push(child);
    return child;
  });
  return { power, started, system };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the system request on Windows', () => {
  it('is held by one helper while wanted, which is ended when it no longer is', () => {
    const { power, started, system } = setup();
    system.start();
    system.start();
    expect(started).toHaveLength(1);
    started[0]!.stdout.emit('data', Buffer.from('held\r\n'));
    vi.advanceTimersByTime(60_000);
    expect(power.start).not.toHaveBeenCalled();

    system.stop();
    expect(started[0]!.stdin.end).toHaveBeenCalled();
    expect(started[0]!.kill).toHaveBeenCalled();
    // Its exit after that is not a failure: nothing is kept on in its place.
    started[0]!.emit('exit', 0);
    expect(power.start).not.toHaveBeenCalled();
  });

  it('keeps the display on instead where the helper cannot hold it', () => {
    for (const fail of ['exit', 'error', 'silence', 'throw'] as const) {
      let next = 1;
      const power = { start: vi.fn((_type: string) => next++), stop: vi.fn() };
      const child = helper();
      const system = windowsSystemAwake(power, () => {
        if (fail === 'throw') throw new Error('no PowerShell');
        return child;
      });
      system.start();
      if (fail === 'exit') child.emit('exit', 1);
      if (fail === 'error') child.emit('error', new Error('ENOENT'));
      if (fail === 'silence') vi.advanceTimersByTime(20_000);
      expect(power.start, fail).toHaveBeenCalledWith('prevent-display-sleep');
      expect(power.start).toHaveBeenCalledTimes(1);
      system.stop();
      expect(power.stop, fail).toHaveBeenCalledWith(1);
    }
  });

  it('follows Keep computer awake', () => {
    const system = { start: vi.fn(), stop: vi.fn() };
    const keepAwake = new KeepAwake({ start: () => 7, stop: vi.fn() }, system);
    keepAwake.set(1, ['s1']);
    keepAwake.set(2, ['s2']);
    expect(system.start).toHaveBeenCalledTimes(1);
    keepAwake.release(1);
    expect(system.stop).not.toHaveBeenCalled();
    keepAwake.stop();
    expect(system.stop).toHaveBeenCalledTimes(1);
  });
});
