/**
 * The web pages a conversation searched or read, by address: what a citation chip's card says about its page (title,
 * a line of it). Read from the WebSearch and WebFetch results in the transcript, so a chip never fetches anything.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Message } from '@atelier/protocol';

export interface SourcePage {
  url: string;
  title?: string;
  snippet?: string;
}

export type SourceIndex = ReadonlyMap<string, SourcePage>;

const NONE: SourceIndex = new Map();

/** An address as the index keys it: no fragment, no "www.", no trailing slash. */
export function sourceKey(url: string): string {
  const parsed = URL.parse(url);
  if (!parsed) return url;
  parsed.hash = '';
  return parsed.href.replace(/^(https?:\/\/)www\d?\./i, '$1').replace(/\/$/, '');
}

const textOf = (content: readonly { type: string; text?: string }[]) => content.flatMap((c) => (c.type === 'text' && c.text ? [c.text] : [])).join('\n');

/** WebSearch's numbered list: "1. Title", the address, then indented lines (published, the snippet, the page). */
export function parseSearchResults(text: string): SourcePage[] {
  const pages: SourcePage[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const head = /^\d+\. (.+)$/.exec(lines[i]!);
    const url = lines[i + 1]?.trim().split(/\s+/)[0];
    if (!head || !url || !/^https?:\/\//.test(url)) continue;
    let snippet: string | undefined;
    for (let j = i + 2; j < lines.length && /^ {3}\S/.test(lines[j]!); j++) {
      const line = lines[j]!.trim();
      if (!/^(Published|Source|Page):/.test(line)) {
        snippet = line;
        break;
      }
    }
    pages.push({ url, title: head[1]!.trim(), ...(snippet ? { snippet } : {}) });
  }
  return pages;
}

/** WebFetch's result: "Source:", maybe "Title:" and "Picture:", then the page or the answer about it. */
export function parseFetchResult(text: string): SourcePage | null {
  const url = /^Source: (\S+)/.exec(text)?.[1];
  if (!url) return null;
  const title = /^Title: (.+)$/m.exec(text)?.[1]?.trim();
  const body = text.split('\n\n').slice(1).find((p) => p.trim() && !p.startsWith('#') && !p.startsWith('!['));
  const snippet = body?.replace(/[*_`[\]]|\(https?:[^)]*\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
  return { url, ...(title ? { title } : {}), ...(snippet ? { snippet } : {}) };
}

export function sourceIndex(messages: readonly Message[]): SourceIndex {
  const names = new Map<string, string>();
  const found = new Map<string, SourcePage>();
  const add = (page: SourcePage) => {
    const key = sourceKey(page.url);
    const known = found.get(key);
    // A page that was read says more than its search result.
    found.set(key, { ...known, ...page, title: page.title ?? known?.title, snippet: page.snippet ?? known?.snippet });
  };
  for (const message of messages)
    for (const part of message.parts) {
      if (part.type === 'tool_call') names.set(part.id, part.name);
      else if (part.type === 'tool_result' && !part.isError) {
        const name = names.get(part.callId);
        if (name === 'WebSearch') parseSearchResults(textOf(part.content)).forEach(add);
        else if (name === 'WebFetch') {
          const page = parseFetchResult(textOf(part.content));
          if (page) add(page);
        }
      }
    }
  return found;
}

const SourcesContext = createContext<SourceIndex>(NONE);

export function SessionSourcesProvider({ messages, children }: { messages: readonly Message[]; children: ReactNode }) {
  const index = useMemo(() => sourceIndex(messages), [messages]);
  return <SourcesContext.Provider value={index}>{children}</SourcesContext.Provider>;
}

/** What the conversation knows about a page, if anything. */
export function useSourcePage(url: string | undefined): SourcePage | undefined {
  const index = useContext(SourcesContext);
  return url ? index.get(sourceKey(url)) : undefined;
}
