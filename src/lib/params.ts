// Parameter types for each adjustment and filter. Ranges and defaults are in ADJUSTMENTS / FILTERS.

/** A curve control point: [input, output], both 0..255. */
export type CurvePoint = [number, number];

export interface AdjustParams {
  brightnessContrast: { brightness: number; contrast: number };
  levels: { inBlack: number; gamma: number; inWhite: number; outBlack: number; outWhite: number };
  curves: { rgb: CurvePoint[]; r: CurvePoint[]; g: CurvePoint[]; b: CurvePoint[] };
  exposure: { exposure: number; offset: number; gamma: number };
  /** colorize: 1 to tint the image with `hue` instead of shifting it. */
  hueSaturation: { hue: number; saturation: number; lightness: number; colorize: 0 | 1 };
  /** Shadows (s), midtones (m) and highlights (h): Cyan–Red, Magenta–Green, Yellow–Blue, each -100..100. */
  colorBalance: { sCR: number; sMG: number; sYB: number; mCR: number; mMG: number; mYB: number; hCR: number; hMG: number; hYB: number };
  vibrance: { vibrance: number; saturation: number };
  blackWhite: { reds: number; yellows: number; greens: number; cyans: number; blues: number; magentas: number };
  invert: {};
  threshold: { level: number };
  posterize: { levels: number };
}

export interface FilterParams {
  gaussianBlur: { radius: number };
  boxBlur: { radius: number };
  motionBlur: { angle: number; distance: number };
  unsharp: { amount: number; radius: number; threshold: number };
  noise: { amount: number; gaussian: 0 | 1; mono: 0 | 1 };
  pixelate: { size: number };
  twirl: { angle: number };
  pinch: { amount: number };
  spherize: { amount: number };
  wave: { amplitude: number; wavelength: number; vertical: 0 | 1 };
  ripple: { amplitude: number; wavelength: number };
}
