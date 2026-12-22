import { describe, expect, it } from 'vitest';
import { answerText, withNamespace } from '../../code/interaction-card.tsx';
import { amountText } from './recipe.tsx';
import { after } from './speech-player.ts';
import { calendarOf, move, routeUrl } from './trip-plan.ts';
import { minuteOf } from './video.tsx';

const stop = (name: string, time?: string) => ({ name, lat: 52.5, lon: 13.4, ...(time ? { time } : {}) });

describe('a trip', () => {
  it('moves a stop and leaves the times where they were', () => {
    const stops = [stop('Museum', '09:00'), stop('Lunch', '12:00'), stop('Park')];
    expect(move(stops, 2, 0).map((s) => [s.time, s.name])).toEqual([['09:00', 'Park'], ['12:00', 'Museum'], [undefined, 'Lunch']]);
    expect(move(stops, 0, 3)).toBe(stops);
    expect(move(stops, 0, -1)).toBe(stops);
  });

  it('is a calendar file other calendars read: times until the next stop, escaped and folded', () => {
    const file = calendarOf('Berlin; 2 days', [{ date: '2026-12-24', stops: [{ ...stop('Museum, old', '09:00'), note: 'Ö'.repeat(60) }, stop('Lunch', '10:30'), stop('Walk')] }, { stops: [stop('Undated')] }], new Date('2026-12-22T10:00:00Z'));
    expect(file).toContain('DTSTART:20261224T090000\r\nDTEND:20261224T103000');
    expect(file).toContain('DTSTART:20261224T103000\r\nDTEND:20261224T123000');
    expect(file).toContain('DTSTART;VALUE=DATE:20261224');
    expect(file).toContain('SUMMARY:Museum\\, old');
    expect(file).not.toContain('Undated');
    expect(file.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(file.replaceAll('\r\n ', '')).toContain(`DESCRIPTION:${'Ö'.repeat(60)}`);
  });

  it('has one route through every stop', () => {
    expect(URL.parse(routeUrl([stop('a'), stop('b'), stop('c')]))?.searchParams.get('waypoints')).toBe('52.5,13.4');
  });
});

it('says amounts as a cook would', () => {
  expect([[1.5, ''], [0.5, 'cup'], [2 / 3, 'cup'], [2, ''], [333, 'g'], [0.75, 'kg'], [12.4, 'g'], [1.98, ''], [0.01, '']].map(([n, u]) => amountText(n as number, u as string))).toEqual(['1½', '½', '⅔', '2', '335', '0.75', '12', '2', '0.1']);
});

it('reads on into the next chapter and stops after the last', () => {
  const pieces = [['a', 'b'], ['c']];
  expect(after(pieces, { chapter: 0, piece: 0 })).toEqual({ chapter: 0, piece: 1 });
  expect(after(pieces, { chapter: 0, piece: 1 })).toEqual({ chapter: 1, piece: 0 });
  expect(after(pieces, { chapter: 1, piece: 0 })).toBeNull();
  expect([minuteOf(65), minuteOf(3725)]).toEqual(['1:05', '1:02:05']);
});

it('says where someone pointed, with what they added', () => {
  const question = { question: 'Where?', header: 'Spot', options: [], multiSelect: false };
  expect(answerText(question, { picked: [], other: 'this one', spots: [{ x: 40.4, y: 20 }] })).toBe('40% from the left, 20% from the top, this one');
  expect(answerText(question, { picked: [], other: null, spots: [{ x: 1, y: 2 }, { x: 3, y: 4 }] })).toBe('spot 1: 1% from the left, 2% from the top; spot 2: 3% from the left, 4% from the top');
  expect(withNamespace('<svg viewBox="0 0 1 1"/>')).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');
});
