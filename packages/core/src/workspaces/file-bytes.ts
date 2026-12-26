/**
 * A workspace file's bytes for the browser (Work's image previews and downloads). The runner scopes the path to
 * the workspace; the size cap keeps one answer to a reasonable message.
 */
import type { Workspace } from './workspace.ts';

/** The runner's own cap for one read. */
export const MAX_FILE_BYTES = 16 * 1024 * 1024;

/** Types the browser may show inline; everything else is served as a download. */
const INLINE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};

/** What a website is told a file is, by its name: the types people hand in, attach and send. */
const FILE_MIME: Record<string, string> = {
  ...INLINE_MIME,
  svg: 'image/svg+xml',
  heic: 'image/heic',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  json: 'application/json',
  xml: 'application/xml',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};
export const fileMime = (name: string): string => FILE_MIME[/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream';

export class FileBytesError extends Error {}

export async function fileBytes(ws: Workspace, path: string): Promise<{ dataBase64: string; mime: string; size: number }> {
  const stat = await ws.runner.call('fs.stat', { path });
  if (stat.type !== 'file') throw new FileBytesError(`${path} isn’t a file.`);
  if (stat.size > MAX_FILE_BYTES) throw new FileBytesError(`${path} is larger than 16 MB; open it from its folder instead.`);
  const read = await ws.runner.call('fs.read', { path, encoding: 'base64', limit: MAX_FILE_BYTES });
  const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  return { dataBase64: read.content, mime: INLINE_MIME[ext] ?? 'application/octet-stream', size: read.size };
}
