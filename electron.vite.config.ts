import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Dev server only: React Fast Refresh needs an inline preamble and a websocket. Production keeps the strict CSP in index.html. */
const devCsp = (): Plugin => ({
  name: 'yohalio-dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace(/(http-equiv="Content-Security-Policy" content=")[^"]*"/,
    `$1default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ws://localhost:* http://localhost:*; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"`),
});

export default defineConfig({
  main: { build: { rollupOptions: { input: resolve('src/main/index.ts') } } },
  preload: {
    build: {
      rollupOptions: {
        input: resolve('src/preload/index.ts'),
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: { root: resolve('src/renderer'), plugins: [react(), devCsp()], build: { rollupOptions: { input: resolve('src/renderer/index.html') } } },
});
