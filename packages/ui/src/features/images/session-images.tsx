/**
 * The images of one conversation by the ids the model knows them by (`img_` + 8 hex of the hash, ARCHITECTURE §23).
 * This is the only table that turns an id into pixels in the page, so an id the model writes in an artifact, a visual
 * or a reply can reach exactly this conversation's images and nothing else.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { imageId, type Message } from '@atelier/protocol';
import { useLiveSession } from '../../lib/live-session.ts';

export interface SessionImage {
  id: string;
  blob: string;
  mime: string;
}

export type ImageIndex = ReadonlyMap<string, SessionImage> & {
  /** The image a tool read from a file, by that file's path (forward slashes, lower case) and by its name alone. */
  readonly byPath?: ReadonlyMap<string, string>;
};

const NONE: ImageIndex = new Map();

/** A file path as the index keys it: forward slashes, lower case, no `./`. */
export const pathKey = (path: string): string => path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

/**
 * Every image a conversation shows: attached, read by a tool, made, or a page's picture WebFetch kept. The mask of a marked area is no picture to show,
 * and isn't here.
 */
export function imageIndex(messages: readonly Message[]): ImageIndex {
  const found = new Map<string, SessionImage>();
  const byPath = new Map<string, string>();
  const add = (blob: string, mime: string) => {
    const id = imageId(blob);
    if (!found.has(id)) found.set(id, { id, blob, mime });
    return id;
  };
  // A reply often names a picture a tool read ("looked at snow-preview.png") by its path: the call says which file.
  const files = new Map<string, string>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === 'image') add(part.blob, part.mime);
      else if (part.type === 'tool_call') {
        const input = part.input as { file_path?: unknown; path?: unknown } | null;
        const file =
          typeof input?.file_path === 'string' ? input.file_path : typeof input?.path === 'string' ? input.path : null;
        if (file) files.set(part.id, file);
      } else if (part.type === 'tool_result') {
        const file = files.get(part.callId);
        for (const content of part.content)
          if (content.type === 'image') {
            const id = add(content.blob, content.mime);
            if (file) {
              const key = pathKey(file);
              byPath.set(key, id);
              byPath.set(key.slice(key.lastIndexOf('/') + 1), id);
            }
          }
        for (const made of part.generated ?? []) add(made.blob, made.mime);
        for (const picture of part.pictures ?? []) add(picture.blob, picture.mime);
        if (part.shown?.kind === 'pictures') for (const row of part.shown.rows) for (const photo of row.photos) add(photo.blob, photo.mime);
        if (part.shown?.kind === 'products') for (const { photo } of part.shown.items) if (photo) add(photo.blob, photo.mime);
      }
    }
  }
  return Object.assign(found, { byPath });
}

const SessionImagesContext = createContext<ImageIndex>(NONE);

/** The conversation's images for everything below it (the transcript's visuals and replies). */
export function SessionImagesProvider({ messages, children }: { messages: readonly Message[]; children: ReactNode }) {
  const index = useMemo(() => imageIndex(messages), [messages]);
  return <SessionImagesContext.Provider value={index}>{children}</SessionImagesContext.Provider>;
}

/** The images of the conversation the page is showing. Empty outside a transcript. */
export const useSessionImages = (): ImageIndex => useContext(SessionImagesContext);

/** The images of a session by its id, for a panel that sits beside the transcript (the artifact panel). */
export function useSessionImagesOf(sessionId: string | undefined): ImageIndex {
  // `useLiveSession` holds the subscription for as long as this is mounted, the same one the page has.
  const live = useLiveSession(sessionId ?? '');
  return useMemo(() => (sessionId ? imageIndex(live.messages) : NONE), [sessionId, live.messages]);
}
