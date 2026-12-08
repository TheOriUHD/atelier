/**
 * Copying an image to the clipboard and saving it as a file, for every place one is shown (generated images, the image
 * right-click menu). Stored files are saved through the platform (a Save dialog on the desktop); others are downloaded.
 */
import { blobOfUrl, saveBlob } from './platform.ts';

/** Images go on the clipboard only with the async Clipboard API, which browsers keep to https and localhost. */
export const canCopyImages = () =>
  typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';

/** The clipboard takes PNG everywhere, and little else, so anything other goes through a canvas. */
export async function pngOf(src: string): Promise<Blob> {
  const blob = await (await fetch(src)).blob();
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('No PNG came out'))), 'image/png'),
  );
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
};

/** A file name for an image: its own when the address ends in one, else "image" with the stored file's first characters. */
export function imageNameFor(src: string, mime: string): string {
  const ext = EXTENSIONS[mime] ?? 'png';
  const sha = blobOfUrl(src);
  if (sha) return `image-${sha.slice(0, 6)}.${ext}`;
  try {
    const last = decodeURIComponent(new URL(src).pathname.split('/').pop() ?? '');
    if (/^[^\\/:*?"<>|]+\.[a-z0-9]{2,5}$/i.test(last)) return last;
  } catch {
    // Not an address with a path: a data or object URL.
  }
  return `image.${ext}`;
}

/** Copies the image at `src` as PNG. Call it in the click itself: Safari allows a clipboard write only there. */
export function copyImage(src: string): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(src) })]);
}

/** Saves the image at `src`: a stored file through the platform, any other by downloading what the page already shows. */
export async function saveImage(src: string): Promise<void> {
  const blob = await (await fetch(src)).blob();
  const name = imageNameFor(src, blob.type);
  const sha = blobOfUrl(src);
  if (sha) return saveBlob(sha, name);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
