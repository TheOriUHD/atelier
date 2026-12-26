/** Whether the backend can be reached right now, for what the window shows: fed by the transport (auth-gate.tsx). */
import { useEffect, useState } from 'react';
import { create } from 'zustand';

export const useLinkUp = create<{ up: boolean }>(() => ({ up: true }));
export const setLinkUp = (up: boolean): void => useLinkUp.setState({ up });

/** Short drops mend themselves unseen; from here on the person is told. */
export const TELL_AFTER_MS = 1_500;

/** The connection has been gone for a moment. */
export function useReconnecting(): boolean {
  const up = useLinkUp((s) => s.up);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (up) return;
    const timer = setTimeout(() => setLate(true), TELL_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [up]);
  return late && !up;
}
