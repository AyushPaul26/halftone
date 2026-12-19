// halftone-editor/ops: Halftone's adjustments and filters as plain functions on RGBA pixels.
// No DOM, no canvas: works in browsers, Web Workers, Node, Deno and Bun.
import { ADJUSTMENTS, adjustDef, curveLut, applyAdjustment, type AdjustType, type AdjustDef, type ParamDef } from '../ops/adjust';
import { FILTERS, applyFilter, type FilterType, type FilterDef } from '../ops/filters';
import type { AdjustParams, FilterParams } from './params';

export { ADJUSTMENTS, FILTERS, curveLut };
export type { AdjustType, FilterType, AdjustDef, FilterDef, ParamDef, AdjustParams, FilterParams };
export type { CurvePoint } from './params';

/** RGBA pixels, 4 bytes per pixel, not premultiplied. A browser ImageData fits this shape. */
export interface Pixels { data: Uint8ClampedArray; width: number; height: number; }

function check(img: Pixels) {
  if (!img || !(img.data instanceof Uint8ClampedArray) || img.data.length !== img.width * img.height * 4)
    throw new TypeError('Expected { data: Uint8ClampedArray, width, height } with width × height × 4 bytes');
}
const copy = (img: Pixels): Pixels => ({ data: new Uint8ClampedArray(img.data), width: img.width, height: img.height });

/** Default parameters of an adjustment. */
export function adjustDefaults<T extends AdjustType>(type: T): AdjustParams[T] {
  const d = adjustDef(type); if (!d) throw new Error(`Unknown adjustment "${type}"`);
  return d.defaults();
}
/** Default parameters of a filter. */
export function filterDefaults<T extends FilterType>(type: T): FilterParams[T] {
  const d = FILTERS.find(f => f.type === type); if (!d) throw new Error(`Unknown filter "${type}"`);
  return Object.fromEntries(d.params.map(p => [p.key, p.def])) as any;
}

/** Applies an adjustment and returns new pixels; the input is not changed. Missing params use the defaults. */
export function adjust<T extends AdjustType>(img: Pixels, type: T, params: Partial<AdjustParams[T]> = {}): Pixels {
  check(img); const out = copy(img);
  applyAdjustment(type, { ...adjustDefaults(type), ...params }, out.data);
  return out;
}
/** Like adjust(), but changes `img.data` in place. */
export function adjustInPlace<T extends AdjustType>(img: Pixels, type: T, params: Partial<AdjustParams[T]> = {}): Pixels {
  check(img); applyAdjustment(type, { ...adjustDefaults(type), ...params }, img.data); return img;
}

/** Applies a filter and returns new pixels (same size); the input is not changed. Missing params use the defaults. */
export function filter<T extends FilterType>(img: Pixels, type: T, params: Partial<FilterParams[T]> = {}): Pixels {
  check(img); const out = copy(img);
  applyFilter(type, { ...filterDefaults(type), ...params }, out);
  return out;
}
/** Like filter(), but changes `img.data` in place. */
export function filterInPlace<T extends FilterType>(img: Pixels, type: T, params: Partial<FilterParams[T]> = {}): Pixels {
  check(img); applyFilter(type, { ...filterDefaults(type), ...params }, img); return img;
}

/** Runs several adjustments and filters in order: [['exposure', { exposure: 0.5 }], ['unsharp', {}]]. */
export function pipeline(img: Pixels, steps: [AdjustType | FilterType, Record<string, any>?][]): Pixels {
  let out = copy(img);
  for (const [type, p] of steps) {
    if (adjustDef(type as AdjustType)) adjustInPlace(out, type as AdjustType, p as any);
    else if (FILTERS.some(f => f.type === type)) filterInPlace(out, type as FilterType, p as any);
    else throw new Error(`Unknown adjustment or filter "${type}"`);
  }
  return out;
}
