import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// A phone or tablet has no hover, and Tailwind leaves `hover:` out there: what shows only under a pointer needs a way
// to show without one, or nobody on touch can reach it.
it('everything that shows on hover shows on touch screens too', () => {
  const root = join(import.meta.dirname, '..');
  const missing = globSync('**/*.tsx', { cwd: root })
    .filter((file) => !file.endsWith('.test.tsx'))
    .flatMap((file) =>
      readFileSync(join(root, file), 'utf8')
        .split('\n')
        .flatMap((line, i) => (/(\bhidden|\bopacity-0)\b[^'"`]*\bgroup-hover/.test(line) && !line.includes('[@media(hover:none)]') ? [`${file}:${i + 1}`] : [])),
    );
  // The transcript's actions say it on a line of their own.
  expect(missing.filter((at) => !at.startsWith('features/chat/transcript.tsx') && !at.startsWith(join('features', 'chat', 'transcript.tsx')))).toEqual([]);
});
