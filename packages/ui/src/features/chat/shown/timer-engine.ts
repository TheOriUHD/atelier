/**
 * The timers of `Show`. They live outside the page's components, so one goes on (and sounds) while its card is scrolled
 * away or another chat is open. Time is measured from the clock, not counted, so a sleeping tab catches up.
 */
export interface TimerStep {
  name: string;
  seconds: number;
}

export interface TimerState {
  running: boolean;
  /** Milliseconds done so far. */
  elapsed: number;
  sound: boolean;
  voice: boolean;
}

interface Timer {
  state: TimerState;
  steps: readonly TimerStep[];
  /** When it was last started, less what was already done. */
  from: number;
  tick: ReturnType<typeof setInterval> | null;
  listeners: Set<() => void>;
}

const timers = new Map<string, Timer>();
let audio: AudioContext | null = null;

function beep(notes: readonly number[]): void {
  if (!audio) return;
  notes.forEach((hz, i) => {
    const at = audio!.currentTime + i * 0.16;
    const tone = audio!.createOscillator();
    const gain = audio!.createGain();
    tone.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.22, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.32);
    tone.connect(gain).connect(audio!.destination);
    tone.start(at);
    tone.stop(at + 0.34);
  });
}

function say(text: string): void {
  if (typeof speechSynthesis === 'undefined') return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

export const totalMs = (steps: readonly TimerStep[]): number => steps.reduce((n, s) => n + s.seconds * 1000, 0);

/** Which step `elapsed` falls in, and how much of it is left. Past the end: the number of steps. */
export function stepAt(steps: readonly TimerStep[], elapsed: number): { index: number; left: number } {
  let rest = elapsed;
  for (const [index, step] of steps.entries()) {
    const ms = step.seconds * 1000;
    if (rest < ms) return { index, left: ms - rest };
    rest -= ms;
  }
  return { index: steps.length, left: 0 };
}

function timer(id: string, steps: readonly TimerStep[]): Timer {
  let t = timers.get(id);
  if (!t) timers.set(id, (t = { state: { running: false, elapsed: 0, sound: true, voice: false }, steps, from: 0, tick: null, listeners: new Set() }));
  return t;
}

function set(t: Timer, change: Partial<TimerState>): void {
  t.state = { ...t.state, ...change };
  for (const l of t.listeners) l();
}

function halt(t: Timer): void {
  if (t.tick) clearInterval(t.tick);
  t.tick = null;
}

function advance(t: Timer): void {
  const before = stepAt(t.steps, t.state.elapsed);
  const total = totalMs(t.steps);
  const elapsed = Math.min(total, Date.now() - t.from);
  const now = stepAt(t.steps, elapsed);
  const over = elapsed >= total;
  if (over) halt(t);
  set(t, { elapsed, running: !over });
  if (now.index !== before.index) {
    if (t.state.sound) beep(over ? [660, 880, 1175] : [880, 1175]);
    if (t.state.voice) say(over ? 'Done.' : t.steps[now.index]!.name);
  } else if (t.state.sound && before.left > 3000 !== now.left > 3000 && t.steps[now.index]!.seconds > 10) beep([660]);
}

export const timerFor = (id: string, steps: readonly TimerStep[]) => {
  const t = timer(id, steps);
  return {
    subscribe: (listener: () => void) => {
      t.listeners.add(listener);
      return () => void t.listeners.delete(listener);
    },
    get: () => t.state,
    start() {
      // Made on a click, which is what lets a page make sound.
      if (typeof AudioContext !== 'undefined') audio ??= new AudioContext();
      void audio?.resume();
      const done = t.state.elapsed >= totalMs(steps);
      if (done) set(t, { elapsed: 0 });
      t.from = Date.now() - t.state.elapsed;
      halt(t);
      t.tick = setInterval(() => advance(t), 200);
      set(t, { running: true });
      if (t.state.voice && stepAt(steps, t.state.elapsed).left === steps[stepAt(steps, t.state.elapsed).index]!.seconds * 1000) say(steps[stepAt(steps, t.state.elapsed).index]!.name);
    },
    pause() {
      halt(t);
      set(t, { running: false });
    },
    /** To the start of step `index`. */
    go(index: number) {
      const elapsed = totalMs(steps.slice(0, Math.max(0, Math.min(steps.length, index))));
      t.from = Date.now() - elapsed;
      const over = elapsed >= totalMs(steps);
      if (over) halt(t);
      set(t, { elapsed, ...(over ? { running: false } : {}) });
      if (t.state.running && t.state.voice) say(steps[index]!.name);
    },
    toggle(what: 'sound' | 'voice') {
      set(t, { [what]: !t.state[what] });
      if (what === 'voice' && !t.state.voice && typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    },
  };
};
