/**
 * Whether a reply ends on a question to the person ("Should I switch the server now?"): the turn is over, and yet it
 * waits for them. The sidebar marks it like a question asked with AskUser, not as finished. Choices listed under the
 * question, code and closing emphasis or emoji don't hide it.
 */
export function asksBack(reply: string): boolean {
  const lines = reply
    .replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  while (lines.length > 1 && /^([-*•]|\d+[.)]|[a-z][.)])\s/i.test(lines.at(-1)!) && !endsAsking(lines.at(-1)!)) lines.pop();
  return endsAsking(lines.at(-1) ?? '');
}

/** The last sentence; a colon after the choices' question ("Which one? Pick:") is rare enough to miss. */
const endsAsking = (line: string): boolean => /[?？؟]$/u.test(line.replace(/[\s*_~`"'”’»)\]\p{Extended_Pictographic}\u{FE0F}\u{200D}]+$/gu, ''));
