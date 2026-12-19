// The app's side of on-device segmentation: picks the model, shows progress, falls back to the
// fast model when the high-quality one can't be used. Nothing here pulls in the ONNX runtime:
// the worker (and its WASM + model) are created on first use only.
import { app } from '../core/app';
import type { Canvas, Rect } from '../core/util';
import { MODELS, Segmenter, subjectMaskWith, type ModelId, type ModelSource, type SegmentProgress } from './engine';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import glueUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';

/** Served next to the app as static files. Apache-2.0, see public/models/README.md. */
export const MODEL_URLS: Record<ModelId, string> = {
  fast: 'models/u2netp.onnx',
  // Split into parts by scripts/fetch-models.mjs (runs before `npm run build`); absent if that couldn't download it.
  quality: 'models/isnet/manifest.json',
};

const PREF = 'ht-ai-model';
let model: ModelId = (() => { try { return localStorage.getItem(PREF) === 'quality' ? 'quality' : 'fast'; } catch { return 'fast'; } })();
export const aiModel = () => model;
export function setAiModel(m: ModelId) {
  model = m;
  try { localStorage.setItem(PREF, m); } catch { /* private mode */ }
}

let seg: Segmenter | null = null;
function segmenter() {
  return seg ||= new Segmenter({
    createWorker: () => new Worker(new URL('./segment.worker.ts', import.meta.url), { type: 'module' }),
    wasmUrl: new URL(wasmUrl, document.baseURI).href,
    glueUrl: new URL(glueUrl, document.baseURI).href,
    threads: Math.min(4, navigator.hardwareConcurrency || 1),
    // With a service worker in charge it already keeps these files (in its on-demand cache); don't store them twice.
    cache: !navigator.serviceWorker?.controller,
  });
}

let busy = false;
const loaded = new Set<ModelId>();
export function aiBusy() { return busy; }

function onProgress(p: SegmentProgress) {
  if (p.stage !== 'download') return;
  const mb = Math.floor(MODELS[p.model].bytes / 1e6);
  if (p.pct === 0) app.toast(p.model === 'quality' ? `Downloading the high-quality AI model (${mb} MB, first use only)…` : 'Downloading the AI model (first use only)…');
  else if (p.model === 'quality' && p.pct && p.pct % 25 === 0 && p.pct < 100) app.toast(`Downloading the high-quality AI model… ${p.pct}%`);
}

const source = (id: ModelId): ModelSource => ({ spec: MODELS[id], url: new URL(MODEL_URLS[id], document.baseURI).href });

/**
 * Finds the main subject in `region` of `src` (a doc-sized canvas) and returns a
 * doc-sized mask canvas (black, alpha = subject), or null if nothing was found.
 */
export async function subjectMask(src: Canvas, region?: Rect): Promise<Canvas | null> {
  if (busy) { app.toast('AI is still working on the last request', 'error'); return null; }
  busy = true;
  const want = model;
  try {
    if (!loaded.has(want)) app.toast(want === 'quality' ? 'Starting high-quality on-device AI…' : 'Starting on-device AI…');
    if (want === 'quality') {
      try {
        const m = await subjectMaskWith(segmenter(), source('quality'), src, region, onProgress);
        loaded.add('quality');
        return m;
      } catch (err: any) {
        console.warn(err);
        app.toast(`High-quality AI model unavailable (${err.message}); using the fast model`, 'error');
      }
    }
    const m = await subjectMaskWith(segmenter(), source('fast'), src, region, onProgress);
    loaded.add('fast');
    return m;
  } finally {
    busy = false;
  }
}
