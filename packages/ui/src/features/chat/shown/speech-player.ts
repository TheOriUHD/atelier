/**
 * The voice of a "listen" card: chapters read by this computer's own voice, a sentence or two at a time, so it can stop,
 * go on, jump and change its pace. One plays at a time; it goes on while its card is scrolled away.
 */
import { guessLanguage, pickVoice, speechChunks } from '../read-aloud.tsx';

export interface SpeechState {
  playing: boolean;
  chapter: number;
  /** The piece of the chapter being read. */
  piece: number;
  rate: number;
}

interface Player {
  state: SpeechState;
  pieces: string[][];
  listeners: Set<() => void>;
}

const players = new Map<string, Player>();
/** Told apart from an utterance that was cancelled, whose end or error may come late. */
let turn = 0;
let current: Player | null = null;

const set = (p: Player, change: Partial<SpeechState>) => {
  p.state = { ...p.state, ...change };
  for (const l of p.listeners) l();
};

function speak(p: Player): void {
  const mine = ++turn;
  speechSynthesis.cancel();
  if (current && current !== p) set(current, { playing: false });
  current = p;
  const text = p.pieces[p.state.chapter]?.[p.state.piece];
  const all = p.pieces.flat().join(' ');
  const voice = pickVoice(speechSynthesis.getVoices(), guessLanguage(all, navigator.language || 'en-US')) as SpeechSynthesisVoice | null;
  if (!text) return set(p, { playing: false });
  const u = new SpeechSynthesisUtterance(text);
  if (voice) [u.voice, u.lang] = [voice, voice.lang];
  u.rate = p.state.rate;
  u.onend = () => {
    if (mine !== turn) return;
    const next = after(p.pieces, p.state);
    if (!next) return set(p, { playing: false, chapter: 0, piece: 0 });
    set(p, next);
    speak(p);
  };
  // Something else began to speak, or the voice failed: it stands where it was.
  u.onerror = () => mine === turn && set(p, { playing: false });
  set(p, { playing: true });
  speechSynthesis.speak(u);
}

/** The piece that follows; null at the end. */
export function after(pieces: readonly (readonly string[])[], { chapter, piece }: Pick<SpeechState, 'chapter' | 'piece'>): Pick<SpeechState, 'chapter' | 'piece'> | null {
  if (piece + 1 < (pieces[chapter]?.length ?? 0)) return { chapter, piece: piece + 1 };
  return chapter + 1 < pieces.length ? { chapter: chapter + 1, piece: 0 } : null;
}

export function speechFor(id: string, chapters: readonly { text: string }[]) {
  let p = players.get(id);
  if (!p) players.set(id, (p = { state: { playing: false, chapter: 0, piece: 0, rate: 1 }, pieces: chapters.map((c) => speechChunks(c.text)), listeners: new Set() }));
  const player = p;
  return {
    pieces: player.pieces,
    subscribe: (listener: () => void) => {
      player.listeners.add(listener);
      return () => void player.listeners.delete(listener);
    },
    get: () => player.state,
    play: () => speak(player),
    pause() {
      if (current === player) {
        turn += 1;
        speechSynthesis.cancel();
      }
      set(player, { playing: false });
    },
    go(chapter: number) {
      set(player, { chapter: Math.max(0, Math.min(player.pieces.length - 1, chapter)), piece: 0 });
      speak(player);
    },
    pace(rate: number) {
      set(player, { rate });
      if (player.state.playing) speak(player);
    },
  };
}
