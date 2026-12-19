// Pure pixel adjustments. Work on RGBA Uint8ClampedArray in place.
// Shared by destructive adjustments, adjustment layers and the worker.

export type AdjustType =
  | 'brightnessContrast' | 'levels' | 'curves' | 'exposure' | 'hueSaturation'
  | 'colorBalance' | 'vibrance' | 'blackWhite' | 'invert' | 'threshold' | 'posterize';

export type Pt = [number, number];

export interface ParamDef { key: string; label: string; min: number; max: number; step?: number; def: number; }

export interface AdjustDef { type: AdjustType; label: string; params: ParamDef[]; defaults: () => any; }

const sliders = (p: ParamDef[]) => () => Object.fromEntries(p.map(d => [d.key, d.def]));

export const ADJUSTMENTS: AdjustDef[] = [
  { type: 'brightnessContrast', label: 'Brightness/Contrast', params: [
    { key: 'brightness', label: 'Brightness', min: -150, max: 150, def: 0 },
    { key: 'contrast', label: 'Contrast', min: -100, max: 100, def: 0 }], defaults: () => ({}) },
  { type: 'levels', label: 'Levels', params: [
    { key: 'inBlack', label: 'Input black', min: 0, max: 253, def: 0 },
    { key: 'gamma', label: 'Midtones (gamma)', min: 0.1, max: 9.99, step: 0.01, def: 1 },
    { key: 'inWhite', label: 'Input white', min: 2, max: 255, def: 255 },
    { key: 'outBlack', label: 'Output black', min: 0, max: 255, def: 0 },
    { key: 'outWhite', label: 'Output white', min: 0, max: 255, def: 255 }], defaults: () => ({}) },
  { type: 'curves', label: 'Curves', params: [], defaults: () => ({ channel: 'rgb', rgb: [[0, 0], [255, 255]], r: [[0, 0], [255, 255]], g: [[0, 0], [255, 255]], b: [[0, 0], [255, 255]] }) },
  { type: 'exposure', label: 'Exposure', params: [
    { key: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.01, def: 0 },
    { key: 'offset', label: 'Offset', min: -0.5, max: 0.5, step: 0.001, def: 0 },
    { key: 'gamma', label: 'Gamma', min: 0.1, max: 9.99, step: 0.01, def: 1 }], defaults: () => ({}) },
  { type: 'hueSaturation', label: 'Hue/Saturation', params: [
    { key: 'hue', label: 'Hue', min: -180, max: 180, def: 0 },
    { key: 'saturation', label: 'Saturation', min: -100, max: 100, def: 0 },
    { key: 'lightness', label: 'Lightness', min: -100, max: 100, def: 0 },
    { key: 'colorize', label: 'Colorize (0/1)', min: 0, max: 1, def: 0 }], defaults: () => ({}) },
  { type: 'colorBalance', label: 'Color Balance', params: [
    { key: 'sCR', label: 'Shadows: Cyan–Red', min: -100, max: 100, def: 0 },
    { key: 'sMG', label: 'Shadows: Magenta–Green', min: -100, max: 100, def: 0 },
    { key: 'sYB', label: 'Shadows: Yellow–Blue', min: -100, max: 100, def: 0 },
    { key: 'mCR', label: 'Midtones: Cyan–Red', min: -100, max: 100, def: 0 },
    { key: 'mMG', label: 'Midtones: Magenta–Green', min: -100, max: 100, def: 0 },
    { key: 'mYB', label: 'Midtones: Yellow–Blue', min: -100, max: 100, def: 0 },
    { key: 'hCR', label: 'Highlights: Cyan–Red', min: -100, max: 100, def: 0 },
    { key: 'hMG', label: 'Highlights: Magenta–Green', min: -100, max: 100, def: 0 },
    { key: 'hYB', label: 'Highlights: Yellow–Blue', min: -100, max: 100, def: 0 }], defaults: () => ({}) },
  { type: 'vibrance', label: 'Vibrance', params: [
    { key: 'vibrance', label: 'Vibrance', min: -100, max: 100, def: 0 },
    { key: 'saturation', label: 'Saturation', min: -100, max: 100, def: 0 }], defaults: () => ({}) },
  { type: 'blackWhite', label: 'Black & White', params: [
    { key: 'reds', label: 'Reds', min: -200, max: 300, def: 40 },
    { key: 'yellows', label: 'Yellows', min: -200, max: 300, def: 60 },
    { key: 'greens', label: 'Greens', min: -200, max: 300, def: 40 },
    { key: 'cyans', label: 'Cyans', min: -200, max: 300, def: 60 },
    { key: 'blues', label: 'Blues', min: -200, max: 300, def: 20 },
    { key: 'magentas', label: 'Magentas', min: -200, max: 300, def: 80 }], defaults: () => ({}) },
  { type: 'invert', label: 'Invert', params: [], defaults: () => ({}) },
  { type: 'threshold', label: 'Threshold', params: [
    { key: 'level', label: 'Level', min: 1, max: 255, def: 128 }], defaults: () => ({}) },
  { type: 'posterize', label: 'Posterize', params: [
    { key: 'levels', label: 'Levels', min: 2, max: 255, def: 4 }], defaults: () => ({}) },
];
for (const a of ADJUSTMENTS) { const base = a.defaults; const s = sliders(a.params); a.defaults = () => ({ ...s(), ...base() }); }
export const adjustDef = (t: AdjustType) => ADJUSTMENTS.find(a => a.type === t)!;

const c255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function applyLut(d: Uint8ClampedArray, lr: Uint8ClampedArray, lg = lr, lb = lr) {
  if (d.byteOffset % 4 === 0 && LITTLE_ENDIAN) { // one 32-bit read and write per pixel
    const u = new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
    for (let i = 0; i < u.length; i++) { const p = u[i]; u[i] = (p & 0xff000000) | (lb[(p >>> 16) & 255] << 16) | (lg[(p >>> 8) & 255] << 8) | lr[p & 255]; }
    return;
  }
  for (let i = 0; i < d.length; i += 4) { d[i] = lr[d[i]]; d[i + 1] = lg[d[i + 1]]; d[i + 2] = lb[d[i + 2]]; }
}
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
function lut(f: (v: number) => number) { const l = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) l[i] = c255(Math.round(f(i))); return l; }

/** Monotone cubic interpolation through control points → 256-entry LUT. */
export function curveLut(pts: Pt[]): Uint8ClampedArray {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const n = p.length;
  if (n < 2) return lut(v => v);
  const dx: number[] = [], m: number[] = [], t: number[] = new Array(n);
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0] || 1e-6; m[i] = (p[i + 1][1] - p[i][1]) / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  return lut(x => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0; while (x > p[i + 1][0]) i++;
    const h = dx[i], u = (x - p[i][0]) / h, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p[i][1] + (u3 - 2 * u2 + u) * h * t[i] + (-2 * u3 + 3 * u2) * p[i + 1][1] + (u3 - u2) * h * t[i + 1];
  });
}

function hue2rgb(p: number, q: number, t: number) {
  if (t < 0) t += 1; if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p;
}
/** rgb2hsl / hsl2rgb without allocating: same arithmetic, results written to out[0..2]. */
function rgb2hslInto(r: number, g: number, b: number, out: Float64Array) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) { out[0] = 0; out[1] = 0; out[2] = l; return; }
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  out[0] = h / 6; out[1] = s; out[2] = l;
}
function hsl2rgbInto(h: number, s: number, l: number, out: Float64Array) {
  if (s === 0) { out[0] = out[1] = out[2] = l * 255; return; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  out[0] = hue2rgb(p, q, h + 1 / 3) * 255; out[1] = hue2rgb(p, q, h) * 255; out[2] = hue2rgb(p, q, h - 1 / 3) * 255;
}

/** Runs an adjustment over RGBA pixels in place (alpha is never changed). */
export function applyAdjustment(type: AdjustType, P: any, d: Uint8ClampedArray) { adjuster(type, P)(d); }

/** An adjustment ready to run. `luts` is set when it is a pure per-channel lookup (r, g, b tables). */
export type Kernel = ((d: Uint8ClampedArray) => void) & { luts?: [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray] };
const withLuts = (lr: Uint8ClampedArray, lg = lr, lb = lr): Kernel => Object.assign((d: Uint8ClampedArray) => applyLut(d, lr, lg, lb), { luts: [lr, lg, lb] as [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray] });
/**
 * Prepares an adjustment once (lookup tables, constants) and returns a function that applies it to
 * any RGBA buffer in place. Every pixel is independent, so it can run on any slice of an image.
 */
export function adjuster(type: AdjustType, P: any): Kernel {
  switch (type) {
    case 'brightnessContrast': {
      const b = P.brightness, c = P.contrast / 100;
      const k = c > 0 ? 1 / (1 - c * 0.99) : 1 + c;
      return withLuts(lut(v => (v + b - 127.5) * k + 127.5));
    }
    case 'levels': {
      const { inBlack: ib, inWhite: iw, gamma: g, outBlack: ob, outWhite: ow } = P;
      return withLuts(lut(v => { let t = Math.min(1, Math.max(0, (v - ib) / Math.max(1, iw - ib))); t = Math.pow(t, 1 / g); return ob + t * (ow - ob); }));
    }
    case 'curves': {
      const m = curveLut(P.rgb), r = curveLut(P.r), g = curveLut(P.g), b = curveLut(P.b);
      return withLuts(lut(v => m[r[v]]), lut(v => m[g[v]]), lut(v => m[b[v]]));
    }
    case 'exposure': {
      const k = Math.pow(2, P.exposure);
      return withLuts(lut(v => { const lin = Math.pow(v / 255, 2.2); let o = Math.max(0, lin * k + P.offset); o = Math.pow(o, 1 / P.gamma); return Math.pow(o, 1 / 2.2) * 255; }));
    }
    case 'hueSaturation': {
      const dh = P.hue / 360, ds = P.saturation / 100, dl = P.lightness / 100, colorize = P.colorize >= 0.5;
      const hc = ((P.hue + 180) / 360), sc = Math.max(0, Math.min(1, 0.25 + ds * 0.75));
      const t = new Float64Array(3);
      return d => {
        for (let i = 0; i < d.length; i += 4) {
          rgb2hslInto(d[i], d[i + 1], d[i + 2], t);
          let h = t[0], s = t[1], l = t[2];
          if (colorize) { h = hc; s = sc; }
          else { h = (h + dh + 1) % 1; s = ds > 0 ? s + (1 - s) * ds * (s > 0 ? 1 : 0) : s * (1 + ds); }
          l = dl > 0 ? l + (1 - l) * dl : l * (1 + dl);
          hsl2rgbInto(h, s, l, t); d[i] = t[0]; d[i + 1] = t[1]; d[i + 2] = t[2];
        }
      };
    }
    case 'colorBalance': {
      const sh = [P.sCR, P.sMG, P.sYB], md = [P.mCR, P.mMG, P.mYB], hi = [P.hCR, P.hMG, P.hYB];
      const [l0r, l0g, l0b] = [0, 1, 2].map(ch => lut(v => {
        const t = v / 255;
        const ws = Math.max(0, 1 - t / 0.33) , wh = Math.max(0, (t - 0.67) / 0.33), wm = 1 - Math.abs(t - 0.5) * 2;
        return v + (sh[ch] * ws + md[ch] * Math.max(0, wm) + hi[ch] * wh) * 0.5;
      }));
      return d => {
        for (let i = 0; i < d.length; i += 4) {
          const l0 = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          const r = l0r[d[i]], g = l0g[d[i + 1]], b = l0b[d[i + 2]];
          const l1 = 0.299 * r + 0.587 * g + 0.114 * b, k = l0 - l1; // preserve luminosity
          d[i] = r + k; d[i + 1] = g + k; d[i + 2] = b + k;
        }
      };
    }
    case 'vibrance': {
      const vib = P.vibrance / 100, sat = P.saturation / 100;
      return d => {
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const mx = Math.max(r, g, b), avg = (r + g + b) / 3;
          const curSat = (mx - Math.min(r, g, b)) / 255;
          const amt = 1 + sat + vib * (1 - curSat) * 1.5;
          d[i] = avg + (r - avg) * amt; d[i + 1] = avg + (g - avg) * amt; d[i + 2] = avg + (b - avg) * amt;
        }
      };
    }
    case 'blackWhite': {
      const w = new Float64Array([P.reds, P.yellows, P.greens, P.cyans, P.blues, P.magentas].map((v: number) => v / 100));
      const t = new Float64Array(3);
      return d => {
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const mn = Math.min(r, g, b), base = mn;
          rgb2hslInto(r, g, b, t); const h = t[0];
          const sector = h * 6, i0 = Math.floor(sector) % 6, i1 = (i0 + 1) % 6, f = sector - Math.floor(sector);
          const weight = w[i0] * (1 - f) + w[i1] * f;
          const chroma = Math.max(r, g, b) - mn;
          const v = base + chroma * weight;
          d[i] = d[i + 1] = d[i + 2] = v;
        }
      };
    }
    case 'invert': return withLuts(lut(v => 255 - v));
    case 'threshold': { const lv = P.level; return d => { for (let i = 0; i < d.length; i += 4) { const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] >= lv ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = v; } }; }
    case 'posterize': { const n = Math.max(2, Math.round(P.levels)); return withLuts(lut(v => Math.round(Math.round(v / 255 * (n - 1)) * 255 / (n - 1)))); }
  }
  return () => {};
}
