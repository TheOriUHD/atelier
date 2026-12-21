import { describe, expect, it } from 'vitest';
import { imageSize } from '../providers/image-size.ts';
import { PAGE_LONG_SIDE, parsePageList, renderPdfPages } from './pdf-pages.ts';

/** A two-page PDF whose second page has its words drawn as lines, not text: what a text extraction never sees. */
function twoPagePdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
    null, // 4: page 1 content
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 6 0 R >>',
    null, // 6: page 2 content
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const streams: Record<number, string> = { 4: 'BT /F1 24 Tf 72 760 Td (Vergleich der Wirtschaftsordnungen) Tj ET', 6: '0 0 0 RG 4 w 100 700 m 300 700 l S 100 600 m 300 500 l S' };
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    const n = i + 1;
    offsets.push(out.length);
    out += body === null ? `${n} 0 obj\n<< /Length ${streams[n]!.length} >>\nstream\n${streams[n]}\nendstream\nendobj\n` : `${n} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe('renderPdfPages', () => {
  it('draws each page as a PNG with its longest side at the reading size', async () => {
    const { total, pages } = await renderPdfPages(twoPagePdf());
    expect(total).toBe(2);
    expect(pages.map((p) => p.number)).toEqual([1, 2]);
    const size = imageSize(pages[1]!.png);
    expect(size?.height).toBe(PAGE_LONG_SIDE);
    expect(Buffer.from(pages[1]!.png.subarray(1, 4)).toString()).toBe('PNG');
  });

  it('draws only the pages asked for, and leaves out those past the end', async () => {
    const { pages } = await renderPdfPages(twoPagePdf(), [2, 9]);
    expect(pages.map((p) => p.number)).toEqual([2]);
  });

  it('refuses a file that is not a PDF', async () => {
    await expect(renderPdfPages(new TextEncoder().encode('not a pdf'))).rejects.toThrow();
  });
});

describe('parsePageList', () => {
  it('reads single pages and ranges, once each, up to the most', () => {
    expect(parsePageList('3')).toEqual([3]);
    expect(parsePageList('1,4,7-9')).toEqual([1, 4, 7, 8, 9]);
    expect(parsePageList('2-4, 3')).toEqual([2, 3, 4]);
    expect(parsePageList('1-50', 10)).toHaveLength(10);
    expect(parsePageList('x')).toBeNull();
    expect(parsePageList('5-2')).toBeNull();
  });
});

