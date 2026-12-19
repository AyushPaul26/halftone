// Downloads the optional high-detail segmentation model (ISNet, Apache-2.0, 178 MB) into
// public/models/isnet/ as 20 MiB parts plus a manifest.json (shared code with the library's
// `halftone-models` command), so every static host can serve it and the browser can show progress.
//
// Runs before `npm run build`. It never fails the build: without network the app offers the
// built-in fast model only. Skip it with HALFTONE_SKIP_MODELS=1.
import { fileURLToPath } from 'node:url';
import { rmSync } from 'node:fs';
import { fetchISNet } from '../packages/halftone-editor/bin/halftone-models.mjs';

const dir = fileURLToPath(new URL('../public/models/isnet/', import.meta.url));
if (process.env.HALFTONE_SKIP_MODELS) console.log('fetch-models: skipped (HALFTONE_SKIP_MODELS)');
else await fetchISNet(dir, m => console.log('fetch-models: ' + m)).catch(err => {
  console.warn(`fetch-models: could not get the ISNet model (${err.message}); building with the fast model only.`);
  rmSync(dir, { recursive: true, force: true });
});
