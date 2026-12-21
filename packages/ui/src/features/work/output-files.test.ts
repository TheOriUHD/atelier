import { describe, expect, it } from 'vitest';
import type { Message, Part, WorkspaceSummary } from '@atelier/protocol';
import { absolutePath, fileKind, fileLinkPath, inFolder, latestRun, openAction, outputFiles, replyFiles } from './output-files.ts';

const ROOT = '/home/ada/reports';
let n = 0;
const message = (role: Message['role'], parts: Part[]): Message =>
  ({ id: `m${++n}`, role, parts, parentId: null, createdAt: n, kind: 'normal' }) as unknown as Message;
const call = (id: string, name: string, input: object): Part => ({ type: 'tool_call', id, name, input }) as Part;
const result = (callId: string, isError = false): Part => ({ type: 'tool_result', callId, content: [{ type: 'text', text: 'ok' }], isError }) as Part;
const text = (t: string): Part => ({ type: 'text', text: t });

describe('outputFiles', () => {
  it('lists files Write and Edit changed in the folder, once each, newest last', () => {
    const messages = [
      message('user', [text('Write the report')]),
      message('assistant', [call('a', 'Write', { file_path: `${ROOT}/report.md`, content: '#' }), call('b', 'Write', { file_path: `${ROOT}/data/q3.csv`, content: 'x' })]),
      message('tool', [result('a'), result('b')]),
      message('assistant', [call('c', 'Edit', { file_path: `${ROOT}/report.md`, old_string: '#', new_string: '# Q3' }), call('d', 'Read', { file_path: `${ROOT}/notes.txt` })]),
      message('tool', [result('c'), result('d')]),
    ];
    expect(outputFiles(messages, ROOT)).toEqual([
      { path: 'data/q3.csv', name: 'q3.csv' },
      { path: 'report.md', name: 'report.md' },
    ]);
  });

  it('counts images SaveImage put in the folder, and not when it failed', () => {
    const messages = [
      message('assistant', [call('a', 'SaveImage', { image: 'img_1', file_path: `${ROOT}/public/hero.png` }), call('b', 'SaveImage', { image: 'img_2', file_path: `${ROOT}/public/no.png` })]),
      message('tool', [result('a'), result('b', true)]),
    ];
    expect(outputFiles(messages, ROOT)).toEqual([{ path: 'public/hero.png', name: 'hero.png' }]);
  });

  it('leaves out failed and unanswered calls and files outside the folder', () => {
    const messages = [
      message('assistant', [
        call('a', 'Write', { file_path: `${ROOT}/denied.md`, content: '' }),
        call('b', 'Write', { file_path: '/tmp/scratch.txt', content: '' }),
        call('c', 'Write', { file_path: `${ROOT}-old/sibling.md`, content: '' }),
        call('d', 'Write', { file_path: 'out/relative.md', content: '' }),
        call('e', 'Write', { file_path: '../escape.md', content: '' }),
        call('f', 'Write', { file_path: `${ROOT}/pending.md`, content: '' }),
      ]),
      message('tool', [result('a', true), result('b'), result('c'), result('d'), result('e')]),
    ];
    expect(outputFiles(messages, ROOT)).toEqual([{ path: 'out/relative.md', name: 'relative.md' }]);
  });

  it('only counts the latest request for the cards at the end of a task', () => {
    const messages = [
      message('user', [text('First')]),
      message('assistant', [call('a', 'Write', { file_path: `${ROOT}/first.md`, content: '' })]),
      message('tool', [result('a')]),
      message('user', [text('Second')]),
      message('assistant', [call('b', 'Write', { file_path: `${ROOT}/second.md`, content: '' })]),
      message('tool', [result('b')]),
      // A Stop hook's hidden feedback continues the same run.
      message('user', [{ type: 'context', text: 'Keep going' } as Part]),
      message('assistant', [call('c', 'Write', { file_path: `${ROOT}/third.md`, content: '' })]),
      message('tool', [result('c')]),
    ];
    expect(outputFiles(latestRun(messages), ROOT).map((f) => f.path)).toEqual(['second.md', 'third.md']);
    expect(outputFiles(messages, ROOT).map((f) => f.path)).toEqual(['first.md', 'second.md', 'third.md']);
  });
});

describe('inFolder', () => {
  it('handles Windows paths', () => {
    expect(inFolder('C:\\work\\site\\out\\a.md', 'C:\\work\\site')).toBe('out/a.md');
    expect(inFolder('C:\\work\\other\\a.md', 'C:\\work\\site')).toBeNull();
  });
});

describe('opening a file', () => {
  const workspace: WorkspaceSummary = { id: 'w', kind: 'local', name: 'reports', root: ROOT, host: null, deviceId: null, available: true, scratch: false, lastUsedAt: 0 };

  it('previews images, Markdown and text, and downloads documents in the browser', () => {
    expect(['chart.png', 'report.md', 'q3.csv', 'build.py', 'Makefile', 'deck.pptx', 'memo.docx'].map(fileKind)).toEqual([
      'image',
      'markdown',
      'text',
      'text',
      'text',
      'other',
      'other',
    ]);
    expect(openAction({ path: 'report.md', name: 'report.md' }, workspace)).toBe('preview');
    // A PDF's pages are drawn by the backend: it previews too.
    expect(fileKind('sheet.PDF')).toBe('pdf');
    expect(openAction({ path: 'sheet.pdf', name: 'sheet.pdf' }, workspace)).toBe('preview');
    // No desktop bridge in the browser: documents download.
    expect(openAction({ path: 'memo.docx', name: 'memo.docx' }, workspace)).toBe('download');
  });

  it('builds the absolute path with the folder’s separator', () => {
    expect(absolutePath(workspace, 'out/a.docx')).toBe(`${ROOT}/out/a.docx`);
    expect(absolutePath({ ...workspace, root: 'C:\\work\\site' }, 'out/a.docx')).toBe('C:\\work\\site\\out\\a.docx');
  });
});

describe('replyFiles', () => {
  it('hands over the files a reply links to, not the script that made them', () => {
    const messages = [
      message('assistant', [call('a', 'Write', { file_path: 'blatt.py', content: 'x' })]),
      message('tool', [result('a')]),
      message('assistant', [text('Done.\n\n[**Download the filled-in sheet**](Wirtschaftsordnungen-ausgefuellt.pdf) and [the notes](sandbox:/mnt/data/out/notes.md).')]),
    ];
    expect(replyFiles(messages, ROOT)).toEqual([
      { path: 'Wirtschaftsordnungen-ausgefuellt.pdf', name: 'Wirtschaftsordnungen-ausgefuellt.pdf' },
      { path: 'out/notes.md', name: 'notes.md' },
    ]);
    // Without a link, what the tools made.
    expect(replyFiles(messages.slice(0, 2), ROOT)).toEqual([{ path: 'blatt.py', name: 'blatt.py' }]);
  });

  it('reads a link as a file in the folder only when it is one', () => {
    expect(fileLinkPath('sheet%20final.pdf', ROOT)).toBe('sheet final.pdf');
    expect(fileLinkPath(`${ROOT}/a/b.pdf`, ROOT)).toBe('a/b.pdf');
    expect(fileLinkPath('https://example.com/a.pdf', ROOT)).toBeNull();
    expect(fileLinkPath('#section', ROOT)).toBeNull();
    expect(fileLinkPath('../secret.pdf', ROOT)).toBeNull();
    expect(fileLinkPath('/etc/passwd.txt', ROOT)).toBeNull();
    expect(fileLinkPath('folder', ROOT)).toBeNull();
  });
});
