#!/usr/bin/env node
/**
 * Bundles what the app draws web content with, so that it needs no internet and no particular server: the artifact
 * runtime (React, Recharts, Lucide, Tailwind), Mermaid, inline visuals and KaTeX. The same sources as the desktop's
 * (packages/ui/artifact-runtime), as plain scripts instead of modules, each compressed (raw deflate, which iOS opens by
 * itself). The results are committed in Sources/WebRuntime; run this again when those sources or packages change:
 *
 *   node apps/ios/scripts/build-web-runtime.mjs [a checkout with node_modules, this one by default]
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, deflateRawSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const packages = resolve(process.argv[2] ?? repo);
const ui = join(repo, 'packages/ui');
const modules = join(packages, 'packages/ui/node_modules');
const store = join(packages, 'node_modules/.pnpm');
const out = join(here, '../Sources/WebRuntime');
const esbuildDir = readdirSync(store).filter((d) => d.startsWith('esbuild@')).sort().at(-1);
const { build } = createRequire(import.meta.url)(join(store, esbuildDir, 'node_modules/esbuild'));

/** Where the scripts come from inside the app (WebSandbox.swift). */
const BASE = 'atelier-web://runtime/';

const common = { bundle: true, minify: true, format: 'iife', target: 'safari26', write: false, legalComments: 'none', nodePaths: [modules], logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' } };
/** The folder of every package that ended up in a bundle: each has a licence to carry. */
const used = new Set(['katex', '@fontsource-variable/inter'].map((name) => realpathSync(join(modules, name))));
const bundle = async (contents, plugins = [], loader = 'ts') => {
  const result = await build({ ...common, metafile: true, absWorkingDir: '/', stdin: { contents, loader, resolveDir: ui }, plugins });
  for (const [path, { bytesInOutput }] of Object.values(result.metafile.outputs).flatMap((o) => Object.entries(o.inputs))) {
    const dir = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(`/${path.replace(/^\//, '')}`)?.[1];
    if (dir && bytesInOutput > 0 && existsSync(join(dir, 'package.json'))) used.add(realpathSync(dir));
  }
  return result.outputFiles[0].text;
};

/** The runtime's own lazy imports become scripts next to it: an iframe without an origin can't load modules. */
const lazy = {
  name: 'lazy',
  setup(b) {
    b.onLoad({ filter: /artifact-runtime\/runtime\.ts$/ }, ({ path }) => {
      let source = readFileSync(path, 'utf8');
      for (const [from, to] of [["import('./widget.tsx')", "Promise.reject(new Error('The app draws widgets itself.'))"], ["import('./react.ts')", "load('react')"], ["import('@tailwindcss/browser')", "load('tailwind')"], ["import('mermaid')", "load('mermaid')"], ["import('marked')", "load('marked')"]]) {
        if (!source.includes(from)) throw new Error(`runtime.ts no longer has ${from}`);
        source = source.replaceAll(from, to);
      }
      return { contents: `${LOAD}\n${source}`, loader: 'ts' };
    });
  },
};
const LOAD = `
const scripts: Record<string, Promise<any>> = {};
function load(name: string): Promise<any> {
  return (scripts[name] ??= (async () => {
    // Diagrams may have formulas in their labels.
    if (name === 'mermaid') await load('katex');
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = ${JSON.stringify(BASE)} + name + '.js';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('This part of the app could not be loaded.'));
      document.head.append(script);
    });
    return (globalThis as any).atelierParts?.[name];
  })());
}`;

/** ELK is a third of Mermaid's size: diagrams that ask for it get Mermaid's own fallback layout. KaTeX is there once. */
const lighter = {
  name: 'lighter',
  setup(b) {
    b.onResolve({ filter: /elk-[A-Z0-9]+\.mjs$/ }, (args) => {
      const dagre = readdirSync(args.resolveDir).find((f) => /^dagre-[A-Z0-9]+\.mjs$/.test(f));
      if (!dagre) throw new Error('Mermaid has no dagre layout to fall back to');
      return { path: join(args.resolveDir, dagre) };
    });
    b.onResolve({ filter: /^katex$/ }, () => ({ path: 'katex', namespace: 'shared' }));
    b.onLoad({ filter: /.*/, namespace: 'shared' }, () => ({ contents: 'export default globalThis.atelierParts.katex', loader: 'js' }));
  },
};

/** What Vite does for `?inline`: a stylesheet as text, a font as a data address. */
const inline = {
  name: 'inline',
  setup(b) {
    b.onResolve({ filter: /\?inline$/ }, (args) => {
      const path = args.path.replace(/\?inline$/, '');
      return { path: path.startsWith('.') ? join(args.resolveDir, path) : join(modules, path), namespace: 'inline' };
    });
    b.onLoad({ filter: /.*/, namespace: 'inline' }, async ({ path }) => {
      if (path.endsWith('.css')) {
        const css = await build({ ...common, format: undefined, entryPoints: [path], external: ['*.woff2', '*.woff'] });
        return { contents: css.outputFiles[0].text, loader: 'text' };
      }
      return { contents: `data:font/woff2;base64,${readFileSync(path).toString('base64')}`, loader: 'text' };
    });
  },
};

const katexDir = realpathSync(join(modules, 'katex'));
const katexCss = readFileSync(join(katexDir, 'dist/katex.min.css'), 'utf8')
  .replace(/,url\([^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, '')
  .replace(/url\((fonts\/[^)]+\.woff2)\)/g, (_, file) => `url(data:font/woff2;base64,${readFileSync(join(katexDir, 'dist', file)).toString('base64')})`);
if (/url\(fonts/.test(katexCss)) throw new Error('a KaTeX font was left out');

const part = (name, body) => `${body}\n(globalThis as any).atelierParts = { ...(globalThis as any).atelierParts, ${name} };`;
const files = {
  'artifact.js': await bundle("import './artifact-runtime/runtime.ts'", [lazy]),
  'react.js': await bundle(part('react', "import * as react from './artifact-runtime/react.ts';")),
  'tailwind.js': await bundle("import '@tailwindcss/browser'"),
  'mermaid.js': await bundle(part('mermaid', "import m from 'mermaid'; const mermaid = { default: m };"), [lighter]),
  'katex.js': await bundle(part('katex', "import katex from 'katex';")),
  'katex.css': katexCss,
  'inline.js': await bundle("import './artifact-runtime/inline.ts'", [inline]),
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let total = 0;
for (const [name, text] of Object.entries(files)) {
  // A `</script>` can't end anything early: these are files, never written into a page.
  const packed = deflateRawSync(Buffer.from(text), { level: constants.Z_BEST_COMPRESSION });
  total += packed.length;
  writeFileSync(join(out, `${name}.deflate`), packed);
  console.log(name.padEnd(14), `${Math.round(text.length / 1024)}K`.padStart(7), `${Math.round(packed.length / 1024)}K`.padStart(7));
}

// The licences of everything above, in one file the app can show.
const seen = new Map();
for (const dir of used) {
  const { name, version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[sc]e|copying)/i.test(f));
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `Licensed under ${typeof license === 'string' ? license : (license?.type ?? 'the terms on its page')}.`;
  // Packages of one project often share a licence word for word: it is printed once, under all their names.
  seen.set(text, [...(seen.get(text) ?? []), `${name} ${version}`]);
}
const licences = [...seen].map(([text, names]) => `${names.sort().join(', ')}\n\n${text}\n`).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
writeFileSync(join(out, 'WebRuntimeLicences.txt'), licences.join(`\n${'-'.repeat(72)}\n\n`));
console.log('total', `${Math.round(total / 1024)}K`);
if (!existsSync(join(out, 'artifact.js.deflate'))) process.exit(1);
