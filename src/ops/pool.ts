// Runs filters and adjustments in a Web Worker when one can start, otherwise on the calling thread.
import { applyFilter, type FilterType } from './filters';
import { applyAdjustment, type AdjustType } from './adjust';

/** Makes the worker that runs ops. The app loads worker.ts as a file; the library build inlines it. */
let makeWorker: () => Worker = () => { throw new Error('no worker'); };
export function setOpsWorker(factory: () => Worker) { makeWorker = factory; }

let worker: Worker | null = null;
let failed = false;
let seq = 1;
const pending = new Map<number, { res: (d: ImageData) => void; rej: (e: any) => void; w: number; h: number }>();

function getWorker(): Worker | null {
  if (failed) return null;
  if (worker) return worker;
  try {
    worker = makeWorker();
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id); if (!p) return;
      pending.delete(e.data.id);
      if (e.data.error) p.rej(new Error(e.data.error));
      else p.res(new ImageData(new Uint8ClampedArray(e.data.buffer), p.w, p.h));
    };
    worker.onerror = () => { failed = true; worker = null; for (const [, p] of pending) p.rej(new Error('worker')); pending.clear(); };
  } catch { failed = true; worker = null; }
  return worker;
}

function runInline(kind: string, type: string, params: any, img: ImageData): ImageData {
  const out = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  if (kind === 'filter') applyFilter(type as FilterType, params, out); else applyAdjustment(type as AdjustType, params, out.data);
  return out;
}

/** Runs a filter/adjustment off the main thread when possible. Input is not modified. */
export async function runOp(kind: 'filter' | 'adjust', type: string, params: any, img: ImageData): Promise<ImageData> {
  const w = getWorker();
  if (!w) return runInline(kind, type, params, img);
  const copy = new Uint8ClampedArray(img.data);
  const id = seq++;
  try {
    return await new Promise<ImageData>((res, rej) => {
      pending.set(id, { res, rej, w: img.width, h: img.height });
      w.postMessage({ id, kind, type, params, width: img.width, height: img.height, buffer: copy.buffer }, [copy.buffer]);
    });
  } catch {
    return runInline(kind, type, params, img);
  }
}
