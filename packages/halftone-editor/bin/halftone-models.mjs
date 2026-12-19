#!/usr/bin/env node
// Copies the files halftone-editor's background removal needs into a folder your site serves,
// so nothing loads from a CDN:
//
//   npx halftone-models public/halftone-ai             fast model + WASM runtime (~20 MB)
//   npx halftone-models public/halftone-ai --quality   also the high-detail ISNet model (178 MB download)
//
// then: configureAI({ baseUrl: '/halftone-ai/' })
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ISNET = {
  url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx',
  sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a',
  bytes: 178648008,
};
// Hosts like Cloudflare cap one file at 25 MiB, so the model is served as 20 MiB parts plus a manifest.
const PART = 20 * 1024 * 1024;

function isnetUpToDate(dir) {
  const mp = join(dir, 'manifest.json');
  if (!existsSync(mp)) return false;
  try { const m = JSON.parse(readFileSync(mp, 'utf8')); return m.sha256 === ISNET.sha256 && m.parts.every(p => existsSync(join(dir, p))); }
  catch { return false; }
}

/** Downloads ISNet (Apache-2.0) into dir as part-NN.onnx files and manifest.json. Skips if already there. */
export async function fetchISNet(dir, log = console.log) {
  if (isnetUpToDate(dir)) { log(`ISNet model already in ${dir}`); return; }
  log(`Downloading the ISNet model (${Math.round(ISNET.bytes / 1048576)} MB)…`);
  const res = await fetch(ISNET.url);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== ISNET.sha256) throw new Error(`checksum mismatch (${sha})`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const parts = [];
  for (let o = 0, i = 0; o < buf.length; o += PART, i++) {
    const name = `part-${String(i).padStart(2, '0')}.onnx`;
    writeFileSync(join(dir, name), buf.subarray(o, o + PART));
    parts.push(name);
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ model: 'isnet-general-use', bytes: buf.length, sha256: sha, parts }, null, 2) + '\n');
  log(`Wrote ${parts.length} parts to ${dir}`);
}

async function main(argv) {
  const args = argv.filter(a => !a.startsWith('--')), quality = argv.includes('--quality');
  if (args.length !== 1 || argv.includes('--help')) {
    console.log('Usage: npx halftone-models <folder> [--quality]\n\nCopies the AI runtime and fast model into <folder>; --quality also downloads the\nhigh-detail ISNet model (178 MB). Then call configureAI({ baseUrl: "<url of folder>/" }).');
    process.exit(args.length === 1 ? 0 : 1);
  }
  const out = resolve(args[0]);
  mkdirSync(out, { recursive: true });
  copyFileSync(fileURLToPath(new URL('../models/u2netp.onnx', import.meta.url)), join(out, 'u2netp.onnx'));
  for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'])
    copyFileSync(fileURLToPath(import.meta.resolve(`onnxruntime-web/${f}`)), join(out, f));
  console.log(`Copied the WASM runtime and fast model to ${out}`);
  if (quality) await fetchISNet(join(out, 'isnet'));
}

// Run as a command (npx goes through a symlink in node_modules/.bin), not when imported.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch(err => { console.error(`halftone-models: ${err.message}`); process.exit(1); });
}
