/** One step of a running task in a few words, for the lock screen: "Reading loop.ts", "Searching for “heat pumps”". */
import { stepLine } from '@atelier/protocol';
import { stepLabel, type BrowserInput } from '../tools/browser.ts';

const STEP_MAX = 120;

const clipped = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
const file = (path: string): string => clipped(path.split(/[\\/]/).filter(Boolean).at(-1) ?? path, 60);
const site = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return clipped(url, 60);
  }
};

/** Null when there is nothing to say that the general word for it ("Running a command") doesn't. */
export function stepWords(name: string, input: unknown): string | null {
  const given = (input ?? {}) as Record<string, unknown>;
  const text = (key: string): string | null => (typeof given[key] === 'string' && given[key].trim() ? given[key].trim() : null);
  const words = (): string | null => {
    // The model's own words for it come first, as on the chat's own line.
    const said = stepLine({ name, input });
    if (said) return said;
    const path = text('file_path') ?? text('notebook_path');
    switch (name) {
      case 'Bash':
        return text('command') && `Running ${clipped(text('command')!, 80)}`;
      case 'Read':
        return path && `Reading ${file(path)}`;
      case 'Write':
        return path && `Writing ${file(path)}`;
      case 'Edit':
      case 'NotebookEdit':
        return path && `Changing ${file(path)}`;
      case 'Grep':
      case 'Glob':
        return text('pattern') && `Looking for “${clipped(text('pattern')!, 60)}”`;
      case 'WebSearch':
        return text('query') && `Searching for “${clipped(text('query')!, 80)}”`;
      case 'WebFetch':
        return text('url') && `Reading ${site(text('url')!)}`;
      case 'Browser': {
        const label = text('action') ? stepLabel(given as unknown as BrowserInput) : 'Working…';
        return label === 'Working…' ? null : label.replace(/…$/, '');
      }
      case 'artifact':
        return text('title') && `Making “${clipped(text('title')!, 80)}”`;
      default: {
        const connector = /^mcp__(.+?)__/.exec(name)?.[1];
        return connector ? `Using ${clipped(connector.replace(/[_-]+/g, ' '), 60)}` : null;
      }
    }
  };
  const said = words();
  return said ? clipped(said, STEP_MAX) : null;
}
