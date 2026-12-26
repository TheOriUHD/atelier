/**
 * Atelier's own windows, as opposed to the other windows the app holds: the screen overlay and the identity sign-in
 * window. Those must never be what opening Atelier shows, and a hidden one must never keep Atelier running after its
 * last real window closed.
 */
interface Tracked {
  isDestroyed(): boolean;
}

export class AppWindows<W extends Tracked> {
  private windows = new Set<W>();
  /** The whole app, as opposed to one session's window or a live view. */
  private full = new Set<W>();
  private last: W | null = null;

  add(win: W, full = true): void {
    this.windows.add(win);
    if (full) this.full.add(win);
  }

  remove(win: W): void {
    this.windows.delete(win);
    this.full.delete(win);
    if (this.last === win) this.last = null;
  }

  /** A window got focus. Another kind of window isn't remembered, so it can't become the one that's shown. */
  focused(win: W): void {
    if (this.windows.has(win)) this.last = win;
  }

  /** Where a chat opens or a command goes that isn't for the window in front: never a pop-out, which has no way back. */
  main(): W | undefined {
    return this.list().find((w) => this.full.has(w));
  }

  /** The open ones, the one used last first. */
  list(): W[] {
    const open = [...this.windows].filter((w) => !w.isDestroyed());
    return this.last && open.includes(this.last) ? [this.last, ...open.filter((w) => w !== this.last)] : open;
  }
}
