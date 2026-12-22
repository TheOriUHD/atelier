import { describe, expect, it } from 'vitest';
import { asksBack } from './asks-back.ts';

describe('asksBack', () => {
  it.each([
    'Done.\n\nShould I switch the server now?',
    'All set. **Want me to commit it?** 🙂',
    'Which one do you want?\n\n- The first\n- The second',
    'Soll ich das so übernehmen („ja“ genügt)?',
    '次に進みますか？',
  ])('is so for %j', (reply) => expect(asksBack(reply)).toBe(true));

  it.each([
    '',
    'Why is the sky blue? Because air scatters blue light.',
    'You asked "why?" and here is the answer.\n\n- Air scatters light',
    'Run this:\n\n```sh\ngrep -E "a?"\n```',
    '```\nready?\n```',
  ])('is not for %j', (reply) => expect(asksBack(reply)).toBe(false));
});
