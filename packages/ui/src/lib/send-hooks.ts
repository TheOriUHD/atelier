import type { Part } from '@atelier/protocol';

/**
 * What a surface adds to sending (the browser extension's side panel: src/panel): before a message goes to a chat, and
 * parts that go with it after the person's own (a context part the model reads and the transcript doesn't show). The
 * app's windows and the web app add nothing.
 */
export const sendHooks: {
  beforeSend(sessionId: string): Promise<void>;
  extraParts(): Part[];
} = {
  beforeSend: async () => {},
  extraParts: () => [],
};
