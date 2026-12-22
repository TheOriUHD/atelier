/** Pictures the model names in a card or a question: one of the conversation's by its id, or a file in the folder. */
import { posix, win32 } from 'node:path';
import { unescapeTags } from '@atelier/protocol';
import { sniffMime } from '../providers/images.ts';
import type { ToolContext } from '../tools/types.ts';
import type { Workspace } from '../workspaces/workspace.ts';

/** A mistake in the call, in words the model can act on. */
export class Misuse extends Error {}

export interface PictureDeps {
  /** A picture or sound of this conversation by the id the model knows it by. */
  known(sessionId: string, id: string): Promise<{ blob: string; mime: string } | null>;
  keep(bytes: Uint8Array, mime: string): Promise<string>;
  workspace(sessionId: string): Promise<Pick<Workspace, 'root' | 'pathSep' | 'runner'> | null>;
}

export async function pictureOf(deps: PictureDeps, ref: string, ctx: ToolContext): Promise<{ blob: string; mime: string }> {
  const name = ref.trim().replace(/^atelier-image:/, '');
  if (/^img_/.test(name)) {
    const found = await deps.known(ctx.sessionId, name);
    if (!found) throw new Misuse(`There's no picture ${name} in this conversation.`);
    return { blob: found.blob, mime: found.mime };
  }
  if (/^https?:/i.test(name)) throw new Misuse('`picture` takes an img_ id or a file path, not a web address.');
  const bytes = await folderFile(deps, name, ctx);
  const mime = sniffMime(bytes);
  if (!mime) throw new Misuse(`${name} isn't a picture (PNG, JPEG, WebP or GIF).`);
  return { blob: await deps.keep(bytes, mime), mime };
}

/** A file of the session's folder, and only of it: no other file goes into a card without anyone being asked. */
export async function folderFile(deps: Pick<PictureDeps, 'workspace'>, path: string, ctx: ToolContext): Promise<Uint8Array> {
  const ws = await deps.workspace(ctx.sessionId);
  if (!ws) throw new Misuse(`This conversation has no folder, so there is no file ${path}.`);
  const at = ws.pathSep === '\\' ? win32 : posix;
  const full = at.resolve(ws.root, unescapeTags(path));
  const inside = at.relative(ws.root, full);
  if (!inside || inside.startsWith('..') || at.isAbsolute(inside)) throw new Misuse(`${path} is outside the folder: copy it there first.`);
  const read = await ws.runner.call('fs.read', { path: full, encoding: 'base64' }, { signal: ctx.signal }).catch((e: unknown) => {
    throw new Misuse(`Couldn't read ${path}: ${e instanceof Error ? e.message : String(e)}`);
  });
  if (read.truncated) throw new Misuse(`${path} is too large to show.`);
  return new Uint8Array(Buffer.from(read.content, 'base64'));
}
