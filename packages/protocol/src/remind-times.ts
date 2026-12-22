/** When "Remind me" brings a chat back, as offered in every app: later today, tonight, tomorrow morning, next week. */
export interface RemindTime {
  id: 'hours' | 'tonight' | 'tomorrow' | 'week';
  label: string;
  at: number;
}

const at = (now: Date, days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();

export function remindTimes(now = new Date()): RemindTime[] {
  const hour = now.getHours();
  // In the small hours "tomorrow" is after the night's sleep.
  const morning = hour < 5 ? 0 : 1;
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { id: 'hours', label: 'In 3 hours', at: Math.ceil((now.getTime() + 3 * 3_600_000) / 300_000) * 300_000 },
    ...(hour >= 5 && hour < 17 ? [{ id: 'tonight' as const, label: 'Tonight', at: at(now, 0, 19) }] : []),
    { id: 'tomorrow', label: 'Tomorrow morning', at: at(now, morning, 9) },
    // On a Sunday that is tomorrow.
    ...(toMonday > 1 ? [{ id: 'week' as const, label: 'Next week', at: at(now, toMonday, 9) }] : []),
  ];
}
