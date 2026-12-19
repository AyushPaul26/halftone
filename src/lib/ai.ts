// On-device background removal for the halftone-editor library. The ONNX runtime, its WASM and
// the model are only loaded the first time one of these runs.
import { Segmenter, MODELS, subjectMaskWith, type ModelId, type SegmentProgress } from '../ai/engine';
import type { Canvas, Rect } from '../core/util';

declare const __HALFTONE_VERSION__: string;
declare const __ORT_VERSION__: string;

export type { ModelId as AIModel, SegmentProgress as AIProgress };

export interface AIOptions {
  /**
   * Folder with the AI files, as written by `npx halftone-models <folder>`:
   * `u2netp.onnx`, `isnet/manifest.json` (with `--quality`), `ort-wasm-simd-threaded.wasm` and `.mjs`.
   * Relative URLs resolve against the page. Individual URLs below win over it.
   */
  baseUrl?: string | URL;
  /** URL of the fast model (`u2netp.onnx`). */
  fastModelUrl?: string | URL;
  /** URL of the high-detail model: ISNet's `manifest.json` (split into parts) or a single `.onnx`. */
  qualityModelUrl?: string | URL;
  /** URL of onnxruntime-web's `ort-wasm-simd-threaded.wasm`. */
  wasmUrl?: string | URL;
  /** URL of onnxruntime-web's `ort-wasm-simd-threaded.mjs` (the WASM loader). Must be same-origin for `threads` > 1. */
  glueUrl?: string | URL;
  /** WASM threads (default 1). More only work on cross-origin isolated pages (COOP + COEP headers), about 3x faster. */
  threads?: number;
  /** Keep downloaded models in Cache Storage so later visits skip the download (default true). */
  cache?: boolean;
}

export interface SubjectOptions {
  /** 'fast' (default, 4.6 MB model, under a second) or 'quality' (ISNet, 178 MB, finer edges, a few seconds). */
  model?: ModelId;
  /** Called while the model downloads (pct 0-100), initializes and runs. */
  onProgress?: (p: SegmentProgress) => void;
}

const CDN = 'https://cdn.jsdelivr.net/npm/';
let opts: AIOptions = {};
let seg: Segmenter | null = null;

/**
 * Says where the AI files are served from. Optional for the fast model: by default the WASM runtime
 * and fast model load from the jsDelivr CDN. The high-detail model has to be self-hosted.
 */
export function configureAI(o: AIOptions) {
  opts = { ...o };
  seg?.dispose(); seg = null;
}

/** Stops the AI worker and frees the model's memory. The next call starts it again. */
export function disposeAI() { seg?.dispose(); seg = null; }

const abs = (u: string | URL) => new URL(String(u), typeof document !== 'undefined' ? document.baseURI : location.href).href;
const fromBase = (file: string) => opts.baseUrl ? new URL(file, abs(String(opts.baseUrl).replace(/\/?$/, '/'))).href : null;

function urls() {
  return {
    wasm: opts.wasmUrl ? abs(opts.wasmUrl) : fromBase('ort-wasm-simd-threaded.wasm') || `${CDN}onnxruntime-web@${__ORT_VERSION__}/dist/ort-wasm-simd-threaded.wasm`,
    glue: opts.glueUrl ? abs(opts.glueUrl) : fromBase('ort-wasm-simd-threaded.mjs') || `${CDN}onnxruntime-web@${__ORT_VERSION__}/dist/ort-wasm-simd-threaded.mjs`,
    fast: opts.fastModelUrl ? abs(opts.fastModelUrl) : fromBase('u2netp.onnx') || `${CDN}halftone-editor@${__HALFTONE_VERSION__}/models/u2netp.onnx`,
    quality: opts.qualityModelUrl ? abs(opts.qualityModelUrl) : fromBase('isnet/manifest.json'),
  };
}

async function segmenter(): Promise<Segmenter> {
  if (seg) return seg;
  const u = urls();
  // The worker (with the ONNX runtime inside) is its own chunk, loaded on first use.
  const { default: AIWorker } = await import('../ai/segment.worker.ts?worker&inline');
  return seg ||= new Segmenter({ createWorker: () => new AIWorker(), wasmUrl: u.wasm, glueUrl: u.glue, threads: opts.threads ?? 1, cache: opts.cache ?? true });
}

/** Finds the main subject of a canvas. Returns a mask the canvas's size (alpha = subject), or null. */
export async function subjectMaskOf(src: Canvas, region: Rect | undefined, o: SubjectOptions = {}): Promise<Canvas | null> {
  const model = o.model ?? 'fast';
  if (!MODELS[model]) throw new Error(`Unknown AI model "${model}" (use 'fast' or 'quality')`);
  const url = urls()[model];
  if (!url) throw new Error('The high-detail model has to be self-hosted: run `npx halftone-models <folder> --quality` and pass configureAI({ baseUrl })');
  return subjectMaskWith(await segmenter(), { spec: MODELS[model], url }, src, region, o.onProgress);
}
