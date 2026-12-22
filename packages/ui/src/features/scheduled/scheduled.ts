/** Scheduled work in the app: the list, and how times read. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { ScheduledItem, When } from '@atelier/protocol';
import { rpc } from '../../lib/rpc.ts';

export const SCHEDULED_KEY = ['scheduled'] as const;
export const PRACTICE_KEY = ['practice'] as const;

/** Undefined while loading, and for good on a server that has no scheduled work yet. */
export function useScheduled(): ScheduledItem[] | undefined {
  return useQuery({ queryKey: SCHEDULED_KEY, queryFn: () => rpc().call('scheduled.list', {}), retry: false, staleTime: Infinity }).data;
}

/** Quiz questions that come back days later; what is due changes with the clock. */
export function usePractice() {
  return useQuery({ queryKey: PRACTICE_KEY, queryFn: () => rpc().call('practice.list', {}), retry: false, refetchInterval: 15 * 60_000 }).data;
}

/** Mounted once: keeps the list current, and tells the backend where this device is (what "at 7" goes by). */
export function useScheduledSync(): void {
  const qc = useQueryClient();
  useEffect(() => rpc().on('practice.changed', () => void qc.invalidateQueries({ queryKey: PRACTICE_KEY })), [qc]);
  useEffect(() => rpc().on('scheduled.changed', () => void qc.invalidateQueries({ queryKey: SCHEDULED_KEY })), [qc]);
  useEffect(() => {
    let told = '';
    const tell = () => {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
      if (!timeZone || timeZone === told) return;
      told = timeZone;
      // An older server doesn't know the call.
      void rpc().call('account.clock', { timeZone }).catch(() => undefined);
    };
    tell();
    // Someone who travelled comes back to a window that stayed open.
    window.addEventListener('focus', tell);
    return () => window.removeEventListener('focus', tell);
  }, []);
}

const clock = (time: string) => new Date(`2026-01-01T${time}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** 1 Monday to 7 Sunday. */
export const dayName = (day: number, style: 'short' | 'long' | 'narrow' = 'short') => new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString('en-US', { weekday: style, timeZone: 'UTC' });

export function whenLabel(when: When): string {
  switch (when.type) {
    case 'once':
      return `${new Date(`${when.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} at ${clock(when.time)}`;
    case 'monthly':
      return `Monthly on day ${when.day} at ${clock(when.time)}`;
    case 'interval':
      return when.minutes % 60 ? `Every ${when.minutes} minutes` : when.minutes === 60 ? 'Every hour' : `Every ${when.minutes / 60} hours`;
    case 'weekly': {
      const days = when.days.length === 7 ? 'Every day' : when.days.join() === '1,2,3,4,5' ? 'Weekdays' : when.days.length === 1 ? `Every ${dayName(when.days[0]!, 'long')}` : when.days.map((d) => dayName(d)).join(', ');
      return `${days} at ${clock(when.time)}`;
    }
  }
}

/** "in 5 min", "today 7:00 AM", "tomorrow 7:00 AM", "Mon 7:00 AM", "Jan 4, 7:00 AM". */
export function momentLabel(at: number, now = Date.now()): string {
  const minutes = Math.round(Math.abs(at - now) / 60_000);
  if (minutes < 60) return at > now ? (minutes ? `in ${minutes} min` : 'in a moment') : minutes ? `${minutes} min ago` : 'just now';
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  if (days === -1) return `yesterday ${time}`;
  if (days > 0 && days < 7) return `${date.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
}

/** What is next for it, or how it ended. */
export function stateLabel(item: ScheduledItem, now = Date.now()): string {
  if (item.lastResult === 'running') return 'Running now';
  if (item.status === 'paused') return 'Paused';
  if (item.status === 'done') return item.lastResult === 'failed' ? 'Failed' : `Done ${item.lastAt ? momentLabel(Math.min(item.lastAt, now), now) : ''}`.trim();
  return item.nextAt ? `Next ${momentLabel(item.nextAt, now)}` : '';
}
