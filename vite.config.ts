import { defineConfig, type Plugin } from 'vite';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';

// Files in public/ that are for the host, not the app, so the service worker shouldn't fetch them.
const NOT_PRECACHED = new Set(['_headers', '_redirects']);
// Big files only some features need (the AI runtime and model): cached the first time they're used,
// in a cache that survives app updates unless these files themselves change.
const ON_DEMAND = (f: string) => f.endsWith('.wasm') || f.endsWith('.onnx');

function listFiles(dir: string, root = dir): string[] {
  let out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out = out.concat(listFiles(p, root));
    else out.push(relative(root, p).split('\\').join('/'));
  }
  return out;
}

/** Writes dist/sw.js: the template in pwa/sw.js plus the list of every built file and a content hash as its version. */
function serviceWorker(): Plugin {
  let publicDir = '';
  return {
    name: 'halftone-sw',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { publicDir = c.publicDir; },
    generateBundle(_opts, bundle) {
      const hash = createHash('sha256'), odHash = createHash('sha256');
      const files: string[] = [], onDemand: string[] = [];
      const add = (name: string, data: string | Uint8Array) => {
        if (ON_DEMAND(name)) { onDemand.push(name); odHash.update(name).update(data); }
        else { files.push(name); hash.update(name).update(data); }
      };
      for (const [name, item] of Object.entries(bundle)) {
        if (name.endsWith('.map')) continue;
        add(name, item.type === 'chunk' ? item.code : item.source);
      }
      for (const name of publicDir ? listFiles(publicDir) : []) {
        if (NOT_PRECACHED.has(name)) continue;
        add(name, readFileSync(join(publicDir, name)));
      }
      // The app shell is cached as the scope URL ("./"), never as index.html: some hosts redirect
      // /index.html to /, and a redirected response can't be served for a page load.
      const precache = ['./', ...files.filter(f => f !== 'index.html').sort().map(f => './' + f)];
      const version = hash.digest('hex').slice(0, 12);
      const src = readFileSync(new URL('./pwa/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', JSON.stringify(version))
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2))
        .replace('__ON_DEMAND_VERSION__', JSON.stringify(odHash.digest('hex').slice(0, 12)))
        .replace('__ON_DEMAND__', JSON.stringify(onDemand.sort().map(f => './' + f), null, 2));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

/** Ships the license and third-party notices with every build (MIT and Apache-2.0 ask for them in copies). */
function notices(): Plugin {
  return {
    name: 'halftone-notices',
    apply: 'build',
    generateBundle() {
      for (const fileName of ['LICENSE', 'THIRD_PARTY_NOTICES.md'])
        this.emitFile({ type: 'asset', fileName, source: readFileSync(new URL('./' + fileName, import.meta.url), 'utf8') });
    },
  };
}

// Cross-origin isolation lets the AI runtime use several threads (about 3x faster). `credentialless`
// keeps cross-origin images and fonts loading without CORP headers. public/_headers sets the same in production.
const ISOLATION = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };

export default defineConfig({
  base: './',
  server: { headers: ISOLATION },
  preview: { headers: ISOLATION },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  worker: { format: 'es' },
  plugins: [notices(), serviceWorker()],
  // onnxruntime-web ships prebuilt ESM + WASM; pre-bundling it breaks its WASM lookup in dev.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
});
