// On-device subject segmentation, independent of the editor UI: used by the app (src/ai/segment.ts)
// and by the halftone-editor library. Nothing here loads the ONNX runtime; the worker it starts
// does, on first use.
import { createCanvas, ctx2d, rectIntersect, rectInt, type Canvas, type Rect } from '../core/util';

/** Which segmentation model to run. */
export type ModelId = 'fast' | 'quality';

/** How a model wants its input prepared. The url says where its weights are served. */
export interface ModelSpec {
  id: ModelId;
  /** Square input size the model was trained at. */
  size: number;
  mean: [number, number, number];
  std: [number, number, number];
  /** Radius of the edge-aware refinement, as a fraction of the working image's longest side. */
  refine: number;
  /** Longest side the result is refined and returned at. */
  work: number;
  /** Approximate download size in bytes (for messages). */
  bytes: number;
}

export const MODELS: Record<ModelId, ModelSpec> = {
  // U²-Net small (Apache-2.0, 4.6 MB): quick, soft edges.
  fast: { id: 'fast', size: 320, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225], refine: 1 / 128, work: 1024, bytes: 4_574_861 },
  // ISNet / DIS general-use (Apache-2.0, 178 MB): much finer edges (hair, fur, thin parts), ~3-12 s per image.
  quality: { id: 'quality', size: 1024, mean: [0.5, 0.5, 0.5], std: [1, 1, 1], refine: 1 / 512, work: 2048, bytes: 178_648_008 },
};

/**
 * A model file to load: a plain `.onnx` URL, or a `manifest.json` URL listing the parts the model
 * was split into (see scripts/fetch-models.mjs), which are fetched in order and joined.
 */
export interface ModelSource { spec: ModelSpec; url: string }

export interface SegmentProgress {
  stage: 'download' | 'init' | 'run';
  /** Download progress 0-100, or -1 when the size is unknown. */
  pct?: number;
  model: ModelId;
}

export interface SegmenterOptions {
  /** Starts the segmentation worker (src/ai/segment.worker.ts). */
  createWorker: () => Worker;
  /** URL of onnxruntime-web's `ort-wasm-simd-threaded.wasm`. */
  wasmUrl: string;
  /**
   * URL of onnxruntime-web's `ort-wasm-simd-threaded.mjs` (its WASM loader). Needed when the worker
   * uses the runtime build without an embedded loader (the library), and for `threads` > 1.
   */
  glueUrl?: string;
  /** WASM threads. More than 1 only helps on cross-origin isolated pages. Default 1. */
  threads?: number;
  /** Keep downloaded models in Cache Storage for later visits. Default true. */
  cache?: boolean;
}

export interface SegmentResult { width: number; height: number; alpha: Uint8ClampedArray }

type Pending = { res: (v: SegmentResult) => void; rej: (e: Error) => void; onProgress?: (p: SegmentProgress) => void; model: ModelId };

/** Runs segmentation models in a worker. One request at a time is fastest, but requests may queue. */
export class Segmenter {
  private worker: Worker | null = null;
  private seq = 1;
  private pending = new Map<number, Pending>();
  constructor(private opts: SegmenterOptions) {}

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const w = this.worker = this.opts.createWorker();
    w.onmessage = (e) => {
      const m = e.data, p = this.pending.get(m.id); if (!p) return;
      if (m.progress) { p.onProgress?.({ ...m.progress, model: p.model }); return; }
      this.pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error)); else p.res({ width: m.width, height: m.height, alpha: new Uint8ClampedArray(m.alpha) });
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      this.fail(new Error(e.message || 'AI worker failed to start'));
    };
    return w;
  }

  private fail(err: Error) {
    for (const [, p] of this.pending) p.rej(err);
    this.pending.clear(); this.worker?.terminate(); this.worker = null;
  }

  /** Predicts a soft subject mask for an image. The result is at most `spec.work` pixels on its longest side. */
  segment(img: ImageData, model: ModelSource, onProgress?: (p: SegmentProgress) => void): Promise<SegmentResult> {
    const w = this.getWorker(), id = this.seq++;
    const data = new Uint8ClampedArray(img.data); // copy: the caller keeps its pixels
    return new Promise<SegmentResult>((res, rej) => {
      this.pending.set(id, { res, rej, onProgress, model: model.spec.id });
      w.postMessage({
        id, width: img.width, height: img.height, buffer: data.buffer,
        model: { ...model.spec, url: model.url },
        wasmUrl: this.opts.wasmUrl, glueUrl: this.opts.glueUrl, threads: this.opts.threads ?? 1, cache: this.opts.cache ?? true,
      }, [data.buffer]);
    });
  }

  /** Stops the worker and frees the model memory. The next segment() starts a new one. */
  dispose() { this.fail(new Error('Segmenter disposed')); }
}

/**
 * Finds the main subject in `region` of `src` and returns a mask canvas the size of `src`
 * (black, alpha = subject), or null if nothing was found.
 */
export async function subjectMaskWith(seg: Segmenter, model: ModelSource, src: Canvas, region?: Rect, onProgress?: (p: SegmentProgress) => void): Promise<Canvas | null> {
  const W = src.width, H = src.height;
  const r = rectIntersect(rectInt(region || { x: 0, y: 0, w: W, h: H }), { x: 0, y: 0, w: W, h: H });
  if (!r || r.w < 4 || r.h < 4) return null;
  const img = ctx2d(src).getImageData(r.x, r.y, r.w, r.h);
  const res = await seg.segment(img, model, onProgress);
  let any = false; for (let i = 0; i < res.alpha.length; i++) if (res.alpha[i] >= 128) { any = true; break; }
  if (!any) return null;
  // alpha map → small canvas → scaled into place on a full-size mask
  const small = createCanvas(res.width, res.height), sd = new ImageData(res.width, res.height);
  for (let i = 0; i < res.alpha.length; i++) sd.data[i * 4 + 3] = res.alpha[i];
  ctx2d(small).putImageData(sd, 0, 0);
  const out = createCanvas(W, H), x = ctx2d(out);
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(small, r.x, r.y, r.w, r.h);
  return out;
}
