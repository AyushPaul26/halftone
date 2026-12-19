// Builds the halftone-editor library (packages/halftone-editor/dist) from src/lib.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const pkg = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const version = (f: string) => JSON.parse(readFileSync(pkg(f), 'utf8')).version as string;

export default defineConfig({
  publicDir: false,
  // Default CDN URLs for the AI runtime and fast model (src/lib/ai.ts) pin these versions.
  define: {
    __HALFTONE_VERSION__: JSON.stringify(version('./packages/halftone-editor/package.json')),
    __ORT_VERSION__: JSON.stringify(version('./node_modules/onnxruntime-web/package.json')),
  },
  base: './',
  resolve: {
    // The runtime build without the WASM loader embedded (and without a `new URL(…wasm)` that lib mode
    // would inline as 15 MB of base64): the loader and WASM are fetched from configureAI()'s URLs instead.
    alias: [{ find: /^onnxruntime-web\/wasm$/, replacement: pkg('./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs') }],
  },
  build: {
    outDir: pkg('./packages/halftone-editor/dist'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
    minify: false,
    lib: {
      entry: { index: pkg('./src/lib/index.ts'), ops: pkg('./src/lib/ops.ts') },
      formats: ['es'],
    },
    rollupOptions: {
      // Dependencies the package lists in its own package.json: the user's bundler resolves them.
      external: [/^ag-psd/, /^utif/, /^gifenc/],
      output: { chunkFileNames: 'chunks/[name]-[hash].js' },
    },
  },
  worker: { format: 'es' },
});
