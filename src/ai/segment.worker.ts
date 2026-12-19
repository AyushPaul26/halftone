// On-device subject segmentation worker. Runs U²-Net (small, the fast default) or ISNet (the
// optional high-quality model), both Apache-2.0, with onnxruntime-web's WASM backend, then refines
// the prediction against the photo with an edge-aware guided filter.
//
// This worker and the ONNX runtime are only loaded the first time an AI command is used.
// Everything it needs (model URL and input format, WASM URL) comes with each request, so the
// same worker serves the app and the halftone-editor library.
import * as ort from 'onnxruntime-web/wasm';

interface ModelMsg { id: string; url: string; size: number; mean: number[]; std: number[]; refine: number; work: number }

const CACHE = 'halftone-models-v1';
const post = (msg: any, transfer: Transferable[] = []) => (self as any).postMessage(msg, transfer);

let configured = false;
function configure(wasmUrl: string, glueUrl: string | undefined, threads: number) {
  if (configured) return; // ort reads these once, on its first session
  configured = true;
  const abs = (u: string) => new URL(u, self.location.href).href;
  // The runtime's loader file. Threads need it same-origin: each thread worker starts from its URL.
  const mt = !!glueUrl && (self as any).crossOriginIsolated && threads > 1 && new URL(abs(glueUrl)).origin === self.location.origin;
  ort.env.wasm.wasmPaths = glueUrl ? { wasm: abs(wasmUrl), mjs: abs(glueUrl) } : { wasm: abs(wasmUrl) };
  ort.env.wasm.numThreads = mt ? Math.min(threads, navigator.hardwareConcurrency || 1) : 1;
  ort.env.wasm.proxy = false;
}

/** Fetches one file, from Cache Storage when we have it, reporting bytes as they arrive. */
async function fetchBytes(url: string, cache: Cache | null, onBytes: (n: number) => void): Promise<Uint8Array> {
  const hit = cache && await cache.match(url);
  if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); onBytes(b.length); return b; }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Model download failed (${res.status} for ${url.split('/').slice(-2).join('/')})`);
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onBytes(value.length); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  try { await cache?.put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* quota */ }
  return buf;
}

/** Loads a model: a single .onnx file, or a manifest.json listing the parts it was split into. */
async function fetchModel(url: string, id: number, useCache: boolean): Promise<Uint8Array> {
  let cache: Cache | null = null;
  if (useCache) try { cache = await caches.open(CACHE); } catch { /* not available (e.g. insecure context) */ }
  let urls = [url], total = 0;
  if (/\.json(\?|$)/.test(url)) {
    const res = await fetch(url, { cache: 'no-cache' }).catch(() => null);
    if (!res?.ok) throw new Error(`Model not available (${res ? res.status : 'offline'})`);
    const m = await res.json();
    urls = m.parts.map((p: string) => new URL(p, res.url || url).href); total = m.bytes || 0;
  }
  let got = 0, lastPct = -1;
  const onBytes = (n: number) => {
    got += n;
    const pct = total ? Math.min(100, Math.floor(got / total * 100)) : -1;
    if (pct !== lastPct && (pct % 5 === 0 || lastPct === -1)) { lastPct = pct; post({ id, progress: { stage: 'download', pct } }); }
  };
  post({ id, progress: { stage: 'download', pct: 0 } }); lastPct = 0;
  const bufs: Uint8Array[] = [];
  for (const u of urls) bufs.push(await fetchBytes(u, cache, onBytes));
  if (bufs.length === 1) return bufs[0];
  const out = new Uint8Array(bufs.reduce((n, b) => n + b.length, 0)); let o = 0;
  for (const b of bufs) { out.set(b, o); o += b.length; }
  return out;
}

// One model in memory at a time: switching models frees the other (ISNet alone needs ~200 MB).
let current: { url: string; session: Promise<ort.InferenceSession> } | null = null;

async function getSession(url: string, id: number, useCache: boolean) {
  if (current?.url !== url) {
    const old = current; current = null;
    if (old) old.session.then(s => s.release()).catch(() => {});
    const session = (async () => {
      const bytes = await fetchModel(url, id, useCache);
      post({ id, progress: { stage: 'init' } });
      return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    })();
    const entry = current = { url, session };
    session.catch(() => { if (current === entry) current = null; });
  }
  return current!.session;
}

function resize(src: ImageData, w: number, h: number): ImageData {
  const a = new OffscreenCanvas(src.width, src.height); a.getContext('2d')!.putImageData(src, 0, 0);
  const b = new OffscreenCanvas(w, h), x = b.getContext('2d', { willReadFrequently: true })!;
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(a, 0, 0, w, h);
  return x.getImageData(0, 0, w, h);
}

/** Bilinear upscale of a single-channel float map. */
function upscale(src: Float32Array, sw: number, sh: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, (y + 0.5) * sh / h - 0.5), y0 = Math.min(sh - 1, Math.floor(fy)), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, (x + 0.5) * sw / w - 0.5), x0 = Math.min(sw - 1, Math.floor(fx)), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const a = src[y0 * sw + x0] + (src[y0 * sw + x1] - src[y0 * sw + x0]) * tx;
      const b = src[y1 * sw + x0] + (src[y1 * sw + x1] - src[y1 * sw + x0]) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** Mean over a (2r+1)² window, clipped at the edges, via a summed-area table. */
function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const W = w + 1, sat = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += src[y * w + x]; sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + row; }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = sat[y1 * W + x1] - sat[y0 * W + x1] - sat[y1 * W + x0] + sat[y0 * W + x0];
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** He et al. guided filter with a grayscale guide: smooths p while snapping it to edges in I. */
export function guidedFilter(I: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h, II = new Float32Array(n), Ip = new Float32Array(n);
  for (let i = 0; i < n; i++) { II[i] = I[i] * I[i]; Ip[i] = I[i] * p[i]; }
  const mI = boxMean(I, w, h, r), mp = boxMean(p, w, h, r), mII = boxMean(II, w, h, r), mIp = boxMean(Ip, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = mII[i] - mI[i] * mI[i], c = mIp[i] - mI[i] * mp[i];
    a[i] = c / (v + eps); b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = boxMean(a, w, h, r), mb = boxMean(b, w, h, r), q = new Float32Array(n);
  for (let i = 0; i < n; i++) q[i] = ma[i] * I[i] + mb[i];
  return q;
}

async function segment(id: number, img: ImageData, m: ModelMsg, useCache: boolean) {
  const sess = await getSession(m.url, id, useCache);
  post({ id, progress: { stage: 'run' } });
  const SIZE = m.size, N = SIZE * SIZE;

  // 1. model input: square, scaled by max value, then normalized the way the model was trained
  const small = resize(img, SIZE, SIZE), d = small.data;
  let max = 1e-6; for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
  const input = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) input[c * N + i] = (d[i * 4 + c] / max - m.mean[c]) / m.std[c];
  const feeds = { [sess.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) };
  const out = await sess.run(feeds, [sess.outputNames[0]]);
  const pred = out[sess.outputNames[0]].data as Float32Array;
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < N; i++) { if (pred[i] < lo) lo = pred[i]; if (pred[i] > hi) hi = pred[i]; }
  const coarse = new Float32Array(N); for (let i = 0; i < N; i++) coarse[i] = (pred[i] - lo) / (hi - lo || 1);

  // 2. refine at working resolution against the photo's luminance
  const k = Math.min(1, m.work / Math.max(img.width, img.height));
  const ww = Math.max(1, Math.round(img.width * k)), wh = Math.max(1, Math.round(img.height * k));
  const guideImg = k < 1 ? resize(img, ww, wh) : img, g = guideImg.data;
  const I = new Float32Array(ww * wh); for (let i = 0; i < I.length; i++) I[i] = (0.299 * g[i * 4] + 0.587 * g[i * 4 + 1] + 0.114 * g[i * 4 + 2]) / 255;
  const p = upscale(coarse, SIZE, SIZE, ww, wh);
  const r = Math.max(2, Math.round(Math.max(ww, wh) * m.refine));
  const q = guidedFilter(I, p, ww, wh, r, 1e-3);

  // 3. tighten the soft ramp a little so edges read as edges, not haze
  const alpha = new Uint8ClampedArray(ww * wh);
  for (let i = 0; i < alpha.length; i++) { const v = (q[i] - 0.1) / 0.8; alpha[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255); }
  post({ id, width: ww, height: wh, alpha: alpha.buffer }, [alpha.buffer]);
}

self.onmessage = async (e: MessageEvent) => {
  const { id, width, height, buffer, model, wasmUrl, glueUrl, threads, cache } = e.data;
  try {
    configure(wasmUrl, glueUrl, threads ?? 1);
    await segment(id, new ImageData(new Uint8ClampedArray(buffer), width, height), model, cache !== false);
  } catch (err: any) {
    post({ id, error: String(err?.message || err) });
  }
};
