// Builds the extension from one source: the worker bundled with esbuild, the side panel (the app's own chat,
// packages/ui/src/panel) built by vite, the manifest and the icon.
//
//   node scripts/build.mjs                     Atelier for Chrome, unpacked, into dist/ (the desktop app ships it as a
//                                              resource: Settings › Computer use › Browser shows where, for "Load unpacked")
//   node scripts/build.mjs --store             the Chrome Web Store upload: out/store/ and out/atelier-for-chrome-<v>.zip,
//                                              the manifest's `key` left out (the store gives the extension an id of its own)
//   node scripts/build.mjs --firefox           Atelier for Firefox, unpacked, into dist-firefox/ (about:debugging › Load
//                                              Temporary Add-on, or the end-to-end test)
//   node scripts/build.mjs --firefox --store   the addons.mozilla.org upload: out/firefox/, out/atelier-for-firefox-<v>.zip
//                                              and the source package reviewers rebuild it from, out/atelier-for-firefox-<v>-source.zip
//
// The Firefox build is the same code with a manifest of Firefox's own (store/firefox.md says why each part is there).
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const store = process.argv.includes('--store');
const firefox = process.argv.includes('--firefox');
const out = join(root, firefox ? (store ? 'out/firefox' : 'dist-firefox') : store ? 'out/store' : 'dist');
/** The repository's packages the extension uses, from their sources (in the AMO source package laid out the same way). */
const packages = join(root, '..', '..', 'packages');
/** The app's UI, whose side panel page (vite.panel.config.ts) the extension carries. */
const ui = join(packages, 'ui');

/** Atelier for Firefox's add-on id: packages/protocol/src/browser.ts FIREFOX_EXTENSION_ID, which the desktop's host allows. */
const FIREFOX_ID = 'atelier@atelierhq.dev';

/** The manifest as Firefox takes it: no Chrome key or debugger, a background script instead of a service worker. */
export function firefoxManifest(chrome) {
  const { key: _key, minimum_chrome_version: _min, background: _bg, side_panel: sidePanel, ...rest } = chrome;
  return {
    ...rest,
    name: 'Atelier for Firefox',
    // Firefox has no debugger for extensions: input happens inside the page (src/page-input.ts). Its sidebar needs no
    // permission (Chrome's side panel does).
    permissions: chrome.permissions.filter((p) => p !== 'debugger' && p !== 'sidePanel'),
    background: { scripts: ['worker.js'], type: 'module' },
    // The same panel as Chrome's side panel, in Firefox's sidebar; the toolbar button opens and closes it (worker.ts).
    ...(sidePanel ? { sidebar_action: { default_panel: sidePanel.default_path, default_title: 'Atelier', default_icon: chrome.icons, open_at_install: false } } : {}),
    browser_specific_settings: {
      gecko: {
        id: FIREFOX_ID,
        // 139 brought tab groups to extensions, 140 the built-in data consent the declaration below needs.
        strict_min_version: '140.0',
        // What the extension sends out of the browser (to the Atelier desktop app, and from there to the model the person
        // chose): the pages it works in, which can show a person's details, payments and messages. Required: it can't work
        // without reading the page.
        data_collection_permissions: { required: ['websiteContent', 'personallyIdentifyingInfo', 'financialAndPaymentInfo', 'personalCommunications'] },
      },
    },
  };
}

// Run as a script it builds; imported (the manifest test) it only lends firefoxManifest.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

async function main() {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  await build({
    entryPoints: { worker: join(root, 'src/worker.ts') },
    outdir: out,
    alias: { '@atelier/protocol': join(packages, 'protocol', 'src', 'index.ts') },
    // Paths in the bundle's comments are from here, wherever the build is started: the same worker.js from the source package.
    absWorkingDir: root,
    bundle: true,
    format: 'esm',
    target: firefox ? 'firefox140' : 'chrome120',
    minify: false,
    legalComments: 'none',
    logLevel: 'warning',
  });
  // What runs inside pages, as one script for chrome.scripting.executeScript (src/kit/index.ts).
  await build({
    entryPoints: { kit: join(root, 'src/kit/index.ts') },
    outdir: out,
    alias: { '@atelier/protocol': join(packages, 'protocol', 'src', 'index.ts') },
    absWorkingDir: root,
    bundle: true,
    format: 'iife',
    target: firefox ? 'firefox140' : 'chrome120',
    minify: false,
    legalComments: 'none',
    logLevel: 'warning',
  });
  // The side panel: the app's chat, built by the UI package's own vite (its pages panel.html and microphone.html, and their assets/).
  const vite = await import(pathToFileURL(createRequire(join(ui, 'package.json')).resolve('vite')).href);
  await vite.build({ root: ui, configFile: join(ui, 'vite.panel.config.ts'), logLevel: 'warn' });
  for (const entry of readdirSync(join(ui, 'dist-panel'))) cpSync(join(ui, 'dist-panel', entry), join(out, entry), { recursive: true });
  const base = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  const manifest = firefox ? firefoxManifest(base) : base;
  if (store) delete manifest.key;
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  cpSync(join(root, 'icon-128.png'), join(out, 'icon-128.png'));

  if (store && !firefox) zip(join(root, 'out', `atelier-for-chrome-${manifest.version}.zip`), out);
  else if (store && firefox) {
    zip(join(root, 'out', `atelier-for-firefox-${manifest.version}.zip`), out);
    // In the repository only: the source package itself has no store/ folder, and its build makes just the add-on.
    if (existsSync(join(root, 'store', 'firefox-source-readme.md'))) sourcePackage(manifest.version);
  } else console.log(`built ${out}`);
}

function zip(file, cwd, entries = ['.']) {
  rmSync(file, { force: true });
  execFileSync('zip', ['-q', '-X', '-r', file, ...entries], { cwd });
  console.log(`built ${file}`);
}

/**
 * The repository's lockfile for the source package: the importers of its members only, and an empty root (its own
 * package.json has no dependencies). The rest (the libraries and their versions) stays as it is: pnpm installs from it
 * what these members need, as `--frozen-lockfile` checks.
 */
export function lockfileFor(lock, members) {
  const start = lock.indexOf('\nimporters:\n');
  const end = lock.indexOf('\npackages:\n');
  const blocks = lock.slice(start + '\nimporters:\n'.length, end).split(/\n(?= {2}\S)/);
  const kept = blocks.filter((block) => members.includes(block.trim().split(':')[0]));
  return `${lock.slice(0, start)}\nimporters:\n\n  .: {}\n\n${kept.map((b) => b.replace(/^\n+|\n+$/g, '')).join('\n\n')}\n${lock.slice(end)}`;
}

/**
 * addons.mozilla.org reviews bundled code from its source: the extension's own files, the repository's packages it
 * bundles (@atelier/protocol for the worker; the side panel is the app's UI, @atelier/ui with @atelier/client and
 * @atelier/protocol), the build script and the pinned esbuild, vite and libraries, laid out as in the repository so the
 * same command builds the same files (store/firefox-source-readme.md says how).
 */
function sourcePackage(version) {
  const repo = join(root, '..', '..');
  const staging = join(root, 'out', 'firefox-source');
  rmSync(staging, { recursive: true, force: true });
  const ext = join(staging, 'apps', 'browser-extension');
  mkdirSync(join(ext, 'scripts'), { recursive: true });
  const notTests = (path) => !/\.test\.tsx?$/.test(path) && !path.includes(`${join('src', 'test')}`);
  cpSync(join(root, 'src'), join(ext, 'src'), { recursive: true, filter: notTests });
  for (const file of ['manifest.json', 'icon-128.png', 'tsconfig.json']) cpSync(join(root, file), join(ext, file));
  // esbuild and vite read the TypeScript settings, so the build there must see the same ones.
  cpSync(join(repo, 'tsconfig.base.json'), join(staging, 'tsconfig.base.json'));
  cpSync(join(root, 'scripts', 'build.mjs'), join(ext, 'scripts', 'build.mjs'));
  for (const name of ['protocol', 'client']) cpSync(join(repo, 'packages', name, 'src'), join(staging, 'packages', name, 'src'), { recursive: true, filter: notTests });
  const uiTo = join(staging, 'packages', 'ui');
  for (const entry of ['src', 'theme', 'public', 'panel.html', 'microphone.html', 'vite.panel.config.ts', 'tsconfig.json']) {
    if (existsSync(join(ui, entry))) cpSync(join(ui, entry), join(uiTo, entry), { recursive: true, filter: notTests });
  }
  for (const name of ['protocol', 'client', 'ui']) cpSync(join(repo, 'packages', name, 'package.json'), join(staging, 'packages', name, 'package.json'));
  cpSync(join(root, 'package.json'), join(ext, 'package.json'));
  // pnpm, as in the repository, with the repository's lockfile: the same libraries at the same versions in the same
  // layout, which a build of 500 chunks needs to come out the same (npm's layout orders some chunks differently).
  const repoPackage = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  writeFileSync(
    join(staging, 'package.json'),
    `${JSON.stringify({ name: 'atelier-for-firefox-source', version, private: true, type: 'module', license: 'PolyForm-Noncommercial-1.0.0', packageManager: repoPackage.packageManager, scripts: { build: 'node apps/browser-extension/scripts/build.mjs --firefox --store' } }, null, 2)}\n`,
  );
  const members = ['packages/protocol', 'packages/client', 'packages/ui', 'apps/browser-extension'];
  const workspace = readFileSync(join(repo, 'pnpm-workspace.yaml'), 'utf8').replace(/^packages:\n(?: {2}- .*\n)+/m, `packages:\n${members.map((m) => `  - ${m}\n`).join('')}`);
  writeFileSync(join(staging, 'pnpm-workspace.yaml'), workspace);
  writeFileSync(join(staging, 'pnpm-lock.yaml'), lockfileFor(readFileSync(join(repo, 'pnpm-lock.yaml'), 'utf8'), members));
  cpSync(join(root, 'store', 'firefox-source-readme.md'), join(staging, 'README.md'));
  zip(join(root, 'out', `atelier-for-firefox-${version}-source.zip`), staging);
  rmSync(staging, { recursive: true, force: true });
}
