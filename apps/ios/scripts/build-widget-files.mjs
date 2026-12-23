#!/usr/bin/env node
/**
 * Writes what the iPhone, iPad and Mac widgets take from packages/protocol/src/widget-runtime.ts: the runtime a widget's
 * script runs in, and Apple's symbol for each icon name. Run it after changing that file:
 *
 *   node apps/ios/scripts/build-widget-files.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WIDGET_ICONS, WIDGET_RUNTIME } from '../../../packages/protocol/src/widget-runtime.ts';

const out = fileURLToPath(new URL('../Shared/Widgets/', import.meta.url));
writeFileSync(`${out}widget-runtime.js`, WIDGET_RUNTIME);
writeFileSync(`${out}widget-icons.json`, `${JSON.stringify(WIDGET_ICONS, null, 1)}\n`);
