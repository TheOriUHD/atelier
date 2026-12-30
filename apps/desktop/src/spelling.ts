/**
 * The languages Chromium checks spelling in. A Mac finds out by itself what is being written; Windows and Linux check only
 * the app's own language until they are told, so a person who writes German and English saw one of them underlined.
 */
export function spellingLanguages(preferred: readonly string[], available: readonly string[]): string[] {
  const found = new Set<string>();
  for (const language of preferred) {
    const base = language.split('-')[0]?.toLowerCase();
    const hit =
      available.find((a) => a.toLowerCase() === language.toLowerCase()) ??
      available.find((a) => a.toLowerCase() === base) ??
      available.find((a) => a.toLowerCase().startsWith(`${base}-`));
    if (hit) found.add(hit);
  }
  // English is in nearly everything one writes to an assistant: names of things, code, prompts.
  if (found.size && ![...found].some((l) => l.toLowerCase().startsWith('en')) && available.includes('en-US')) found.add('en-US');
  return [...found].slice(0, 5);
}
