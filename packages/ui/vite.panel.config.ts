// The browser extension's side panel (src/panel): the app's chat built as a page of the extension. The extension's build
// (apps/browser-extension/scripts/build.mjs) runs this and copies dist-panel into the extension.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    outDir: 'dist-panel',
    emptyOutDir: true,
    // No source maps in the extension: the source package carries the source.
    sourcemap: false,
    target: 'es2023',
    // An extension page may run only its own scripts: no inline ones, no module preload helper written into the page.
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { panel: 'panel.html', microphone: 'microphone.html', options: 'options.html' } },
  },
});
