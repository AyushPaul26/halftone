import { type Canvas, createCanvas, ctx2d, type Rect, alphaBounds } from './util';
import { blurCanvas, dilate } from '../render/composite';

export type SelMode = 'new' | 'add' | 'subtract' | 'intersect';

export function emptyMask(w: number, h: number) { return createCanvas(w, h); }

export function pathMask(w: number, h: number, path: Path2D, antialias = true): Canvas {
  const c = createCanvas(w, h), x = ctx2d(c);
  x.imageSmoothingEnabled = antialias;
  x.fillStyle = '#000'; x.fill(path, 'evenodd');
  return c;
}

export function combine(w: number, h: number, existing: Canvas | null, add: Canvas, mode: SelMode): Canvas | null {
  if (mode === 'new' || !existing) {
    if (mode === 'subtract') return existing;
    if (mode === 'intersect' && !existing) return add;
    return add;
  }
  const c = createCanvas(w, h), x = ctx2d(c);
  x.drawImage(existing, 0, 0);
  x.globalCompositeOperation = mode === 'add' ? 'source-over' : mode === 'subtract' ? 'destination-out' : 'destination-in';
  x.drawImage(add, 0, 0);
  return isEmpty(c) ? null : c;
}

export function isEmpty(c: Canvas) { return !alphaBounds(c, 0); }

export function invert(w: number, h: number, m: Canvas | null): Canvas | null {
  const c = createCanvas(w, h), x = ctx2d(c);
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  if (!m) return null; // inverse of "everything" is nothing
  x.globalCompositeOperation = 'destination-out'; x.drawImage(m, 0, 0);
  return isEmpty(c) ? null : c;
}

export function feather(m: Canvas, r: number): Canvas { return blurCanvas(m, r * 2); }

export function grow(m: Canvas, r: number): Canvas {
  const d = dilate(m, r);
  return threshold(d, 128);
}
export function shrink(w: number, h: number, m: Canvas, r: number): Canvas | null {
  const inv = createCanvas(w, h), x = ctx2d(inv);
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  x.globalCompositeOperation = 'destination-out'; x.drawImage(m, 0, 0);
  // pad border so edges shrink too
  const grown = dilate(inv, r);
  const out = createCanvas(w, h), ox = ctx2d(out);
  ox.drawImage(m, 0, 0);
  ox.globalCompositeOperation = 'destination-out'; ox.drawImage(grown, 0, 0);
  const t = threshold(out, 128);
  return isEmpty(t) ? null : t;
}
export function border(w: number, h: number, m: Canvas, r: number): Canvas | null {
  const g = grow(m, r / 2), s = shrink(w, h, m, r / 2);
  if (!s) return g;
  const x = ctx2d(g); x.globalCompositeOperation = 'destination-out'; x.drawImage(s, 0, 0);
  return g;
}
export function threshold(m: Canvas, t: number): Canvas {
  const x = ctx2d(m), img = x.getImageData(0, 0, m.width, m.height), d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= t ? 255 : 0;
  const c = createCanvas(m.width, m.height); ctx2d(c).putImageData(img, 0, 0);
  return c;
}

export function maskFromAlpha(w: number, h: number, src: Canvas, sx: number, sy: number): Canvas | null {
  const c = createCanvas(w, h), x = ctx2d(c);
  x.drawImage(src, sx, sy);
  x.globalCompositeOperation = 'source-in'; x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  return isEmpty(c) ? null : c;
}

/** Flood-fill / global color match on an image. Returns an alpha mask. */
export function magicWand(img: ImageData, sx: number, sy: number, tol: number, contiguous: boolean, antialias = true): Canvas {
  const { width: w, height: h, data: d } = img;
  sx = Math.floor(sx); sy = Math.floor(sy);
  const out = new ImageData(w, h), o = out.data;
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) { const c = createCanvas(w, h); return c; }
  const si = (sy * w + sx) * 4;
  const r0 = d[si], g0 = d[si + 1], b0 = d[si + 2], a0 = d[si + 3];
  const t = tol * 1.0;
  const match = (i: number) => Math.max(Math.abs(d[i] - r0), Math.abs(d[i + 1] - g0), Math.abs(d[i + 2] - b0), Math.abs(d[i + 3] - a0)) <= t;
  if (!contiguous) {
    for (let i = 0; i < d.length; i += 4) if (match(i)) o[i + 3] = 255;
  } else {
    const seen = new Uint8Array(w * h);
    const stack = [sx, sy];
    while (stack.length) {
      const y = stack.pop()!, x0 = stack.pop()!;
      let x = x0;
      while (x >= 0 && !seen[y * w + x] && match((y * w + x) * 4)) x--;
      x++;
      let up = false, dn = false;
      while (x < w && !seen[y * w + x] && match((y * w + x) * 4)) {
        seen[y * w + x] = 1; o[(y * w + x) * 4 + 3] = 255;
        if (y > 0) { const m = !seen[(y - 1) * w + x] && match(((y - 1) * w + x) * 4); if (m && !up) { stack.push(x, y - 1); up = true; } else if (!m) up = false; }
        if (y < h - 1) { const m = !seen[(y + 1) * w + x] && match(((y + 1) * w + x) * 4); if (m && !dn) { stack.push(x, y + 1); dn = true; } else if (!m) dn = false; }
        x++;
      }
    }
  }
  const c = createCanvas(w, h); ctx2d(c).putImageData(out, 0, 0);
  return antialias ? blurCanvas(c, 1) : c;
}

/** Select pixels by similarity to a color, with soft falloff ("fuzziness"). */
export function colorRange(img: ImageData, r0: number, g0: number, b0: number, fuzz: number): Canvas {
  const { width: w, height: h, data: d } = img;
  const out = new ImageData(w, h), o = out.data;
  for (let i = 0; i < d.length; i += 4) {
    const dist = Math.sqrt(((d[i] - r0) ** 2 + (d[i + 1] - g0) ** 2 + (d[i + 2] - b0) ** 2) / 3);
    const v = dist <= fuzz * 0.5 ? 1 : dist >= fuzz ? 0 : 1 - (dist - fuzz * 0.5) / (fuzz * 0.5);
    o[i + 3] = (v * d[i + 3]);
  }
  const c = createCanvas(w, h); ctx2d(c).putImageData(out, 0, 0);
  return c;
}

/** Edges of the mask (threshold 50%) as a Path2D, for marching ants. */
export function outline(m: Canvas): { path: Path2D; bounds: Rect | null } {
  const w = m.width, h = m.height;
  const d = ctx2d(m).getImageData(0, 0, w, h).data;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] >= 128;
  const p = new Path2D();
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  // horizontal edges, merged into runs
  for (let y = 0; y <= h; y++) {
    let run = -1;
    for (let x = 0; x <= w; x++) {
      const e = x < w && inside(x, y - 1) !== inside(x, y);
      if (e && run < 0) run = x;
      if (!e && run >= 0) { p.moveTo(run, y); p.lineTo(x, y); run = -1; }
    }
  }
  for (let x = 0; x <= w; x++) {
    let run = -1;
    for (let y = 0; y <= h; y++) {
      const e = y < h && inside(x - 1, y) !== inside(x, y);
      if (e && run < 0) run = y;
      if (!e && run >= 0) { p.moveTo(x, run); p.lineTo(x, y); run = -1; }
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] >= 128) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { path: p, bounds: x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } };
}
