import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { editorCommand } from './open-in.ts';

it('hands the folder over whole on every system', () => {
  expect(editorCommand('darwin', 'vscode', '/Users/me/My app')).toEqual({ file: 'open', args: ['-a', 'Visual Studio Code', '/Users/me/My app'], shell: false });
  expect(editorCommand('linux', 'cursor', '/home/me/My app')).toEqual({ file: 'cursor', args: ['/home/me/My app'], shell: false });
  const windows = editorCommand('win32', 'vscode', 'C:\\Users\\Jo Smith\\a & b');
  expect(windows.file).toBe('code "%ATELIER_FOLDER%"');
  expect(windows.env).toEqual({ ATELIER_FOLDER: 'C:\\Users\\Jo Smith\\a & b' });
  expect(editorCommand('win32', 'cursor', 'D:\\').env).toEqual({ ATELIER_FOLDER: 'D:\\.' });
});

it.runIf(process.platform === 'win32')('arrives as one argument in a .cmd', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atelier-open-'));
  try {
    writeFileSync(join(dir, 'got.cjs'), "require('node:fs').writeFileSync(require('node:path').join(__dirname, 'got.json'), JSON.stringify(process.argv.slice(2)))");
    writeFileSync(join(dir, 'code.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0got.cjs" %*\r\n`);
    const folder = 'C:\\Users\\Jo Smith\\a & b 100%';
    const { file, args, shell, env } = editorCommand('win32', 'vscode', folder);
    await new Promise<void>((resolve, reject) => execFile(file, args, { shell, env: { ...process.env, PATH: `${dir};${process.env.PATH}`, ...env } }, (error) => (error ? reject(error) : resolve())));
    expect(JSON.parse(readFileSync(join(dir, 'got.json'), 'utf8'))).toEqual([folder]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
