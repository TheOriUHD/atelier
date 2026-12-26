import { describe, expect, it } from 'vitest';
import { fileName, isFile, kindOf, namedIn } from './files.ts';

describe('a downloaded file', () => {
  it('is called what the site calls it', () => {
    expect(namedIn('attachment; filename="Rechnung 12.pdf"')).toBe('Rechnung 12.pdf');
    expect(namedIn('attachment; filename=plain.csv; size=3')).toBe('plain.csv');
    expect(namedIn("attachment; filename=\"Bericht.pdf\"; filename*=UTF-8''Bericht%20M%C3%A4rz.pdf")).toBe('Bericht März.pdf');
    expect(namedIn('inline')).toBeNull();
  });

  it('else by its address, with an ending that fits, and never as a path', () => {
    expect(fileName(null, 'https://x.example/files/report%202026?dl=1', 'application/pdf')).toBe('report 2026.pdf');
    expect(fileName('../../.ssh/authorized_keys', 'https://x.example/', 'text/plain')).toBe('authorized_keys.txt');
    expect(fileName(null, 'https://x.example/', 'application/zip')).toBe('download.zip');
  });

  it('is told apart from a page', () => {
    expect(isFile(kindOf('text/html; charset=utf-8'), null)).toBe(false);
    expect(isFile('text/html', 'attachment; filename=page.html')).toBe(true);
    expect(isFile('application/pdf', 'inline')).toBe(true);
  });
});
