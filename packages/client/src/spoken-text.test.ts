import { describe, expect, it } from 'vitest';
import { dropSpoken, editSpoken, hearSpoken, settledEnd, startSpoken, type SpokenText } from './spoken-text.ts';

const hear = (s: SpokenText, ...heard: string[]) => heard.reduce((now, words) => hearSpoken(now, words).text, s);
const live = (s: SpokenText) => s.value.slice(s.from, s.to);

describe('dictated words that can be edited while they are spoken', () => {
  it('go where the caret was, and change as the service rewords them', () => {
    const s = hear(startSpoken('Note: end', 5, 5), 'Hello wor', 'Hello world.');
    expect([s.value, live(s)]).toEqual(['Note: Hello world. end', 'Hello world.']);
    expect(hear(startSpoken('Hi'), 'there', '').value).toBe('Hi');
  });

  it('settle once the person changed something and speaks on; only the new words are live', () => {
    let s = editSpoken(hear(startSpoken(''), 'I like green tee'), 'I like black tea');
    expect(live(s)).toBe('I like black tea');
    // Nothing new was said: the edit stays, however the service rewords what it heard.
    s = hear(s, 'I like green tea.', 'I like green tea.');
    expect(s.value).toBe('I like black tea');
    s = hear(s, 'I like green tea. And cof', 'I like green tea, and coffee');
    expect([s.value, live(s)]).toEqual(['I like black tea, and coffee', ', and coffee']);
    s = hear(editSpoken(s, 'We like black tea, and coffee'), 'I like green tea, and coffee too');
    expect([s.value, live(s)]).toEqual(['We like black tea, and coffee too', 'too']);
  });

  it('say whether there are new words, after which the caret goes', () => {
    const s = editSpoken(hear(startSpoken(''), 'one two'), 'One two');
    expect(hearSpoken(s, 'one two.').grew).toBe(false);
    expect(hearSpoken(s, 'one two three').grew).toBe(true);
    expect(hearSpoken(hear(startSpoken(''), 'one two'), 'One, two.').grew).toBe(false);
  });

  it('finish the word that was being heard, unless it was changed', () => {
    const s = hear(startSpoken(''), 'Say hello to the wor');
    expect(hear(editSpoken(s, 'say hello to the wor'), 'Say hello to the world today').value).toBe('say hello to the world today');
    expect(hear(editSpoken(s, 'Say hello to the team'), 'Say hello to the world today').value).toBe('Say hello to the team today');
    expect(hear(editSpoken(hear(startSpoken(''), 'no I can'), 'No I can'), "no I can't go").value).toBe("No I can't go");
  });

  it('go on at the end of the box after text was typed there, and after the dictated part in the middle of a text', () => {
    expect(hear(editSpoken(hear(startSpoken(''), 'one'), 'one, typed'), 'one two').value).toBe('one, typed two');
    const middle = hear(startSpoken('Dear Ada, bye', 9, 9), 'thank you');
    expect(middle.value).toBe('Dear Ada, thank you bye');
    expect(hear(editSpoken(middle, 'Dear Ben, thank you bye'), 'thank you very much').value).toBe('Dear Ben, thank you very much bye');
  });

  it('keep typed text apart from words not said yet', () => {
    const s = editSpoken(startSpoken(''), 'typed');
    expect(live(s)).toBe('');
    expect(hear(s, 'spoken').value).toBe('typed spoken');
    expect(dropSpoken(hear(s, 'spoken')).value).toBe('typed');
  });

  it('survive everything being deleted', () => {
    const s = editSpoken(hear(startSpoken(''), 'wrong start'), '');
    expect(hear(s, 'wrong start again', 'wrong start again please').value).toBe('again please');
  });

  it('drop only what is still live', () => {
    expect(dropSpoken(hear(startSpoken('Keep'), 'not this'))).toEqual({ value: 'Keep', caret: 4 });
    // A selection the words replaced is back.
    expect(dropSpoken(hear(startSpoken('one two', 0, 3), 'three')).value).toBe('one two');
    const s = hear(editSpoken(hear(startSpoken(''), 'one two'), 'One two'), 'one two three');
    expect(dropSpoken(s).value).toBe('One two');
    expect(dropSpoken(editSpoken(s, 'one two three')).value).toBe('one two');
  });

  it('find the settled part again in a long dictation that was reworded', () => {
    const start = 'so the first thing is the garden it needs water twice a week and the roses want cutting before march '.repeat(12);
    const long = `${start}then call the plumber about the tap in room 78 because it drips at night`;
    const reworded = `${start}Then, call the plumber about the tap in room seventy-eight, because it drips at night.`;
    expect(reworded.slice(settledEnd(reworded, long))).toBe('.');
    expect(`${reworded} New words`.slice(settledEnd(`${reworded} New words`, long))).toBe('. New words');
    // The same words said again are new.
    expect(hear(editSpoken(hear(startSpoken(''), 'very'), 'Very'), 'very very very').value).toBe('Very very very');
  });

  it('work without spaces between words', () => {
    expect(hear(editSpoken(hear(startSpoken(''), '你好'), '您好'), '你好世界').value).toBe('您好世界');
  });
});
