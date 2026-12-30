/** "Open in › Cursor / VS Code": what is started for it. */
export interface EditorCommand {
  file: string;
  args: string[];
  shell: boolean;
  env?: Record<string, string>;
}

export function editorCommand(platform: NodeJS.Platform, editor: 'cursor' | 'vscode', folder: string): EditorCommand {
  if (platform === 'darwin') return { file: 'open', args: ['-a', editor === 'cursor' ? 'Cursor' : 'Visual Studio Code', folder], shell: false };
  const file = editor === 'cursor' ? 'cursor' : 'code';
  if (platform !== 'win32') return { file, args: [folder], shell: false };
  // On Windows both are .cmd files, which only cmd.exe starts, and it takes its line apart at spaces and `&`. The folder
  // comes in a variable between quotes: a path can hold no quote, and a `%` in it is not read again. A drive's own
  // folder ends in a backslash, which would escape the closing quote.
  return { file: `${file} "%ATELIER_FOLDER%"`, args: [], shell: true, env: { ATELIER_FOLDER: folder.endsWith('\\') ? `${folder}.` : folder } };
}
