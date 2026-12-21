/** Paths in a conversation's folder: no imports, so the markdown renderer can use them too. */

/** `path` relative to `root`, or null when it lies outside it. Tools usually get absolute paths. */
export function inFolder(path: string, root: string): string | null {
  if (!path) return null;
  const absolute = /^([\\/]|[A-Za-z]:[\\/])/.test(path);
  if (absolute && !(path.startsWith(root) && /[\\/]/.test(path[root.length] ?? ''))) return null;
  const parts = (absolute ? path.slice(root.length + 1) : path).split(/[\\/]+/).filter((p) => p && p !== '.');
  return parts.length && !parts.includes('..') ? parts.join('/') : null;
}

/** A link's target as a path in the folder, or null for a web address, an anchor or a path outside it. */
export function fileLinkPath(href: string, root: string): string | null {
  // A scheme (two letters or more: `C:\` is a drive) is a web address or the like, except ChatGPT's `sandbox:`.
  if (/^(#|[a-z][a-z0-9+.-]+:)/i.test(href) && !/^sandbox:/i.test(href)) return null;
  let path = href.replace(/^sandbox:/i, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not percent-encoded: as written.
  }
  // ChatGPT's habit: its sandbox's /mnt/data stands for the folder.
  path = path.replace(/^\/mnt\/data(?=\/)/, root);
  return /\.[A-Za-z0-9]{1,8}$/.test(path) ? inFolder(path, root) : null;
}
