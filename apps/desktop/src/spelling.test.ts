import { expect, it } from 'vitest';
import { spellingLanguages } from './spelling.ts';

const available = ['de', 'en-AU', 'en-GB', 'en-US', 'fr', 'pt-BR', 'pt-PT'];

it('takes every language the person set, in the names Chromium knows', () => {
  expect(spellingLanguages(['de-AT', 'en-GB'], available)).toEqual(['de', 'en-GB']);
  expect(spellingLanguages(['pt'], available)).toEqual(['pt-BR', 'en-US']);
});

it('adds English to another language, and leaves the choice alone when none is known', () => {
  expect(spellingLanguages(['de-DE'], available)).toEqual(['de', 'en-US']);
  expect(spellingLanguages(['ja-JP'], available)).toEqual([]);
});
