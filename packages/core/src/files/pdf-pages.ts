/**
 * A PDF's pages as pictures (PNG), for a model that sees images but doesn't read PDFs itself: a worksheet, a scan or a
 * form keeps most of what matters out of its text layer, which is all a text extraction gives (the heading of a sheet
 * whose tasks are drawn). PDFium in WebAssembly (`@hyzyla/pdfium/inline`, its engine embedded in the bundle): nothing
 * native to ship with the server or the desktop app.
 */
import { deflateSync } from 'node:zlib';
import { PDFiumLibrary } from '@hyzyla/pdfium/inline';

/** The longest side a page is drawn at: what vision models read detail from without the image being reduced further. */
export const PAGE_LONG_SIDE = 1568;
/** Pages drawn by default: a model sees more as text, and asks for others by number. */
export const DEFAULT_PAGES = 10;

let library: Promise<PDFiumLibrary> | null = null;
const pdfium = () => (library ??= PDFiumLibrary.init({ disableBase64Warning: true }).catch((e: unknown) => {
  library = null;
  throw e;
}));

export interface PdfPages {
  /** How many pages the PDF has. */
  total: number;
  /** The pages drawn, by number (from 1), as PNG. */
  pages: { number: number; png: Uint8Array }[];
}

/**
 * Draws the pages asked for (numbers from 1; by default the first `DEFAULT_PAGES`), white behind, the longest side
 * `PAGE_LONG_SIDE` pixels. Pages past the end are left out. Throws for a file that isn't a PDF or is locked.
 */
export async function renderPdfPages(bytes: Uint8Array, wanted?: readonly number[]): Promise<PdfPages> {
  const lib = await pdfium();
  const doc = await lib.loadDocument(bytes);
  try {
    const total = doc.getPageCount();
    const numbers = (wanted ?? Array.from({ length: Math.min(total, DEFAULT_PAGES) }, (_, i) => i + 1)).filter((n) => n >= 1 && n <= total);
    const pages: PdfPages['pages'] = [];
    for (const number of numbers) {
      const page = doc.getPage(number - 1);
      try {
        const { originalWidth, originalHeight } = page.getOriginalSize();
        const scale = PAGE_LONG_SIDE / Math.max(originalWidth, originalHeight, 1);
        const drawn = await page.render({ scale, render: 'bitmap', colorSpace: 'RGBA', transparent: false });
        pages.push({ number, png: encodePng(drawn.width, drawn.height, drawn.data) });
      } finally {
        page.close();
      }
    }
    return { total, pages };
  } finally {
    doc.destroy();
  }
}

/**
 * Page numbers from a list like "3", "2-5" or "1,4,7-9" (from 1), in order, each once; null for one that can't be read.
 * At most `max` pages.
 */
export function parsePageList(text: string, max = DEFAULT_PAGES): number[] | null {
  const out: number[] = [];
  for (const piece of text.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(piece);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 1 || to < from) return null;
    for (let n = from; n <= to && out.length < max; n++) if (!out.includes(n)) out.push(n);
  }
  return out.length ? out : null;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** An RGBA bitmap as an RGB PNG (pages are opaque; dropping alpha makes the file a quarter smaller). */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = row + 1 + x * 3;
      raw[to] = rgba[from]!;
      raw[to + 1] = rgba[from + 1]!;
      raw[to + 2] = rgba[from + 2]!;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', new Uint8Array(0))]));
}
