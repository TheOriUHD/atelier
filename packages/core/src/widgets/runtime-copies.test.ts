import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { WIDGET_ICONS, WIDGET_RUNTIME } from '@atelier/protocol';

it('is the same in the iPhone, iPad and Mac widgets (node apps/ios/scripts/build-widget-files.mjs)', () => {
  const file = (name: string) => readFileSync(new URL(`../../../../apps/ios/Shared/Widgets/${name}`, import.meta.url), 'utf8');
  expect(file('widget-runtime.js')).toBe(WIDGET_RUNTIME);
  expect(JSON.parse(file('widget-icons.json'))).toEqual(WIDGET_ICONS);
});
