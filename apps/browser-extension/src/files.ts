// A downloaded file's name and kind, from what the site said about it.

const ENDINGS: Record<string, string> = {
  'application/pdf': 'pdf', 'application/zip': 'zip', 'application/json': 'json', 'text/csv': 'csv', 'text/plain': 'txt', 'text/calendar': 'ics', 'text/vcard': 'vcf',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'video/mp4': 'mp4',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx', 'application/vnd.ms-excel': 'xls', 'application/msword': 'doc', 'application/epub+zip': 'epub',
};

export const kindOf = (contentType: string | null | undefined): string => (contentType ?? '').split(';')[0]!.trim().toLowerCase();

/** The name in a Content-Disposition header: the encoded one (`filename*`) before the plain one. */
export function namedIn(disposition: string | null | undefined): string | null {
  if (!disposition) return null;
  const encoded = /filename\*\s*=\s*([\w-]*)'[^']*'([^;]+)/i.exec(disposition);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[2]!.trim());
    } catch {
      // Not UTF-8: the plain one.
    }
  }
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(disposition);
  const name = (plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2])?.trim();
  return name || null;
}

/** A name for a file: what the site or the page called it, else the end of its address, with an ending that fits. */
export function fileName(said: string | null | undefined, url: string, mime: string): string {
  let name = said?.trim() ?? '';
  if (!name && /^https?:/.test(url)) {
    const last = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '';
    try {
      name = decodeURIComponent(last);
    } catch {
      name = last;
    }
  }
  name = name.split(/[\\/]/).at(-1)!.trim() || 'download';
  const ending = ENDINGS[mime];
  return /\.[a-z0-9]{1,8}$/i.test(name) || !ending ? name : `${name}.${ending}`;
}

/** Whether an answer to a page load is a file rather than a page to look at. */
export function isFile(mime: string, disposition: string | null | undefined): boolean {
  if (/^\s*attachment/i.test(disposition ?? '')) return true;
  return !!mime && !['text/html', 'application/xhtml+xml'].includes(mime);
}
