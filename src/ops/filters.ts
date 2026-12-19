// Pure pixel filters on {data,width,height}. Shared by main thread and worker.
import type { ParamDef } from './adjust';

export interface Img { data: Uint8ClampedArray; width: number; height: number; }

export type FilterType = 'gaussianBlur' | 'motionBlur' | 'unsharp' | 'noise' | 'pixelate' | 'twirl' | 'pinch' | 'wave' | 'ripple' | 'spherize' | 'boxBlur';

export interface FilterDef { type: FilterType; label: string; group: string; params: ParamDef[]; }

export const FILTERS: FilterDef[] = [
  { type: 'gaussianBlur', label: 'Gaussian Blur…', group: 'Blur', params: [{ key: 'radius', label: 'Radius (px)', min: 0.1, max: 250, step: 0.1, def: 4 }] },
  { type: 'boxBlur', label: 'Box Blur…', group: 'Blur', params: [{ key: 'radius', label: 'Radius (px)', min: 1, max: 250, def: 5 }] },
  { type: 'motionBlur', label: 'Motion Blur…', group: 'Blur', params: [
    { key: 'angle', label: 'Angle (°)', min: -180, max: 180, def: 0 },
    { key: 'distance', label: 'Distance (px)', min: 1, max: 500, def: 20 }] },
  { type: 'unsharp', label: 'Unsharp Mask…', group: 'Sharpen', params: [
    { key: 'amount', label: 'Amount (%)', min: 1, max: 500, def: 100 },
    { key: 'radius', label: 'Radius (px)', min: 0.1, max: 100, step: 0.1, def: 1.5 },
    { key: 'threshold', label: 'Threshold', min: 0, max: 255, def: 0 }] },
  { type: 'noise', label: 'Add Noise…', group: 'Noise', params: [
    { key: 'amount', label: 'Amount (%)', min: 0, max: 400, step: 0.5, def: 12 },
    { key: 'gaussian', label: 'Gaussian (0/1)', min: 0, max: 1, def: 1 },
    { key: 'mono', label: 'Monochromatic (0/1)', min: 0, max: 1, def: 0 }] },
  { type: 'pixelate', label: 'Mosaic…', group: 'Pixelate', params: [{ key: 'size', label: 'Cell size (px)', min: 2, max: 200, def: 10 }] },
  { type: 'twirl', label: 'Twirl…', group: 'Distort', params: [{ key: 'angle', label: 'Angle (°)', min: -999, max: 999, def: 50 }] },
  { type: 'pinch', label: 'Pinch…', group: 'Distort', params: [{ key: 'amount', label: 'Amount (%)', min: -100, max: 100, def: 50 }] },
  { type: 'spherize', label: 'Spherize…', group: 'Distort', params: [{ key: 'amount', label: 'Amount (%)', min: -100, max: 100, def: 60 }] },
  { type: 'wave', label: 'Wave…', group: 'Distort', params: [
    { key: 'amplitude', label: 'Amplitude (px)', min: 1, max: 200, def: 10 },
    { key: 'wavelength', label: 'Wavelength (px)', min: 2, max: 999, def: 80 },
    { key: 'vertical', label: 'Vertical too (0/1)', min: 0, max: 1, def: 1 }] },
  { type: 'ripple', label: 'Ripple…', group: 'Distort', params: [
    { key: 'amplitude', label: 'Amplitude (px)', min: 1, max: 100, def: 6 },
    { key: 'wavelength', label: 'Wavelength (px)', min: 2, max: 200, def: 18 }] },
];

/** Separable box blur on premultiplied float channels. */
function boxBlurH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const iarr = 1 / (r + r + 1), W1 = w - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let c = 0; c < 4; c++) {
      let val = 0;
      for (let k = -r; k <= r; k++) val += src[(row + Math.min(W1, Math.max(0, k))) * 4 + c];
      for (let x = 0; x < w; x++) {
        dst[(row + x) * 4 + c] = val * iarr;
        const add = Math.min(W1, x + r + 1), sub = Math.max(0, x - r);
        val += src[(row + add) * 4 + c] - src[(row + sub) * 4 + c];
      }
    }
  }
}
function transpose(src: Float32Array, dst: Float32Array, w: number, h: number) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 4, d = (x * h + y) * 4;
    dst[d] = src[s]; dst[d + 1] = src[s + 1]; dst[d + 2] = src[s + 2]; dst[d + 3] = src[s + 3];
  }
}
function boxesForGauss(sigma: number, n: number) {
  const wIdeal = Math.sqrt((12 * sigma * sigma / n) + 1);
  let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
  const wu = wl + 2, mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  return Array.from({ length: n }, (_, i) => (i < m ? wl : wu));
}
function toPremul(d: Uint8ClampedArray) {
  const f = new Float32Array(d.length);
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; f[i] = d[i] * a; f[i + 1] = d[i + 1] * a; f[i + 2] = d[i + 2] * a; f[i + 3] = d[i + 3]; }
  return f;
}
function fromPremul(f: Float32Array, d: Uint8ClampedArray) {
  for (let i = 0; i < d.length; i += 4) { const a = f[i + 3]; const k = a > 0 ? 255 / a : 0; d[i] = f[i] * k; d[i + 1] = f[i + 1] * k; d[i + 2] = f[i + 2] * k; d[i + 3] = a; }
}
export function blurFloat(f: Float32Array, w: number, h: number, radii: number[]) {
  let a: Float32Array = f, b: Float32Array = new Float32Array(f.length);
  for (const r of radii) { if (r < 1) continue; boxBlurH(a, b, w, h, r); [a, b] = [b, a]; }
  transpose(a, b, w, h); [a, b] = [b, a];
  for (const r of radii) { if (r < 1) continue; boxBlurH(a, b, h, w, r); [a, b] = [b, a]; }
  transpose(a, b, h, w);
  return b;
}
export function gaussianBlur(img: Img, radius: number) {
  if (radius < 0.3) return;
  const sigma = radius;
  const radii = boxesForGauss(sigma, 3).map(s => Math.floor((s - 1) / 2));
  const out = blurFloat(toPremul(img.data), img.width, img.height, radii);
  fromPremul(out, img.data);
}
export function boxBlur(img: Img, radius: number) {
  const out = blurFloat(toPremul(img.data), img.width, img.height, [Math.round(radius)]);
  fromPremul(out, img.data);
}

/** Bilinear sample with edge clamp, writes into out at o. */
function sample(src: Uint8ClampedArray, w: number, h: number, x: number, y: number, out: Uint8ClampedArray, o: number) {
  x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4;
  for (let c = 0; c < 4; c++) {
    const a = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * fx;
    const b = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * fx;
    out[o + c] = a + (b - a) * fy;
  }
}
export { sample as bilinearSample };

function displace(img: Img, fn: (x: number, y: number) => [number, number]) {
  const { width: w, height: h } = img, src = img.data.slice(), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [sx, sy] = fn(x, y); sample(src, w, h, sx, sy, d, (y * w + x) * 4); }
}

export function applyFilter(type: FilterType, P: any, img: Img) {
  const { width: w, height: h, data: d } = img;
  const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2;
  switch (type) {
    case 'gaussianBlur': gaussianBlur(img, P.radius); break;
    case 'boxBlur': boxBlur(img, P.radius); break;
    case 'motionBlur': {
      const src = toPremul(d), out = new Float32Array(d.length);
      const a = (P.angle * Math.PI) / 180, dx = Math.cos(a), dy = -Math.sin(a), n = Math.max(1, Math.round(P.distance));
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, al = 0;
        for (let k = 0; k <= n; k++) {
          const t = k - n / 2;
          const sx = Math.min(w - 1, Math.max(0, Math.round(x + dx * t))), sy = Math.min(h - 1, Math.max(0, Math.round(y + dy * t)));
          const i = (sy * w + sx) * 4; r += src[i]; g += src[i + 1]; b += src[i + 2]; al += src[i + 3];
        }
        const o = (y * w + x) * 4, k = 1 / (n + 1);
        out[o] = r * k; out[o + 1] = g * k; out[o + 2] = b * k; out[o + 3] = al * k;
      }
      fromPremul(out, d);
      break;
    }
    case 'unsharp': {
      const blurred: Img = { width: w, height: h, data: d.slice() };
      gaussianBlur(blurred, P.radius);
      const amt = P.amount / 100, th = P.threshold;
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) {
        const diff = d[i + c] - blurred.data[i + c];
        if (Math.abs(diff) >= th) d[i + c] = d[i + c] + diff * amt;
      }
      break;
    }
    case 'noise': {
      const amt = (P.amount / 100) * 128, gauss = P.gaussian >= 0.5, mono = P.mono >= 0.5;
      const rnd = () => (gauss ? (Math.random() + Math.random() + Math.random() - 1.5) * 1.15 : Math.random() * 2 - 1) * amt;
      for (let i = 0; i < d.length; i += 4) {
        if (mono) { const n = rnd(); d[i] += n; d[i + 1] += n; d[i + 2] += n; }
        else { d[i] += rnd(); d[i + 1] += rnd(); d[i + 2] += rnd(); }
      }
      break;
    }
    case 'pixelate': {
      const s = Math.max(2, Math.round(P.size));
      for (let by = 0; by < h; by += s) for (let bx = 0; bx < w; bx += s) {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        const ex = Math.min(w, bx + s), ey = Math.min(h, by + s);
        for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * w + x) * 4, al = d[i + 3]; r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; n++; }
        const k = a ? 1 / a : 0;
        for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * w + x) * 4; d[i] = r * k; d[i + 1] = g * k; d[i + 2] = b * k; d[i + 3] = a / n; }
      }
      break;
    }
    case 'twirl': {
      const ang = (P.angle * Math.PI) / 180;
      displace(img, (x, y) => {
        const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
        if (r >= R) return [x, y];
        const t = ang * (1 - r / R) ** 2, c = Math.cos(t), s = Math.sin(t);
        return [cx + dx * c - dy * s, cy + dx * s + dy * c];
      });
      break;
    }
    case 'pinch': case 'spherize': {
      const amt = P.amount / 100;
      displace(img, (x, y) => {
        const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy) / R;
        if (r >= 1 || r === 0) return [x, y];
        const m = type === 'pinch'
          ? 1 + amt * 0.6 * Math.sin(Math.PI * r)
          : 1 + amt * ((2 / Math.PI) * Math.asin(r) / r - 1);
        return [cx + dx * m, cy + dy * m];
      });
      break;
    }
    case 'wave': {
      const A = P.amplitude, L = P.wavelength, v = P.vertical >= 0.5;
      displace(img, (x, y) => [x + A * Math.sin((2 * Math.PI * y) / L), v ? y + A * Math.sin((2 * Math.PI * x) / L) : y]);
      break;
    }
    case 'ripple': {
      const A = P.amplitude, L = P.wavelength;
      displace(img, (x, y) => { const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy) || 1, o = A * Math.sin((2 * Math.PI * r) / L); return [x + (dx / r) * o, y + (dy / r) * o]; });
      break;
    }
  }
}
