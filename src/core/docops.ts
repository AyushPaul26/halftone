import { app } from './app';
import { type Doc, type Layer, bump, newLayer, refreshVector } from './doc';
import { type Canvas, createCanvas, ctx2d, type Rect, alphaBounds } from './util';
import { renderList, renderLayerAlone, compositeNew } from '../render/composite';

/** Transforms a doc-space canvas by M into a new canvas of size w×h. */
function xform(src: Canvas, sx: number, sy: number, w: number, h: number, M: DOMMatrix, smooth = true): Canvas {
  const c = createCanvas(w, h), x = ctx2d(c);
  x.imageSmoothingEnabled = smooth; x.imageSmoothingQuality = 'high';
  x.setTransform(M);
  x.drawImage(src, sx, sy);
  // the context outlives this call (ctx2d returns the same one): later edits must start untransformed
  x.setTransform(1, 0, 0, 1, 0, 0);
  return c;
}

/** High-quality downscale via successive halving. */
function resample(src: Canvas, sx: number, sy: number, w: number, h: number, M: DOMMatrix, smooth: boolean): Canvas {
  const scale = Math.sqrt(Math.abs(M.a * M.d - M.b * M.c));
  if (!smooth || scale >= 0.5) return xform(src, sx, sy, w, h, M, smooth);
  // step down by halves first
  let cur = src, curScale = 1, ox = sx, oy = sy;
  while (curScale * 0.5 > scale) {
    const nw = Math.max(1, Math.round(cur.width / 2)), nh = Math.max(1, Math.round(cur.height / 2));
    const n = createCanvas(nw, nh), x = ctx2d(n); x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, nw, nh);
    cur = n; curScale *= 0.5;
  }
  const M2 = M.multiply(new DOMMatrix().translate(ox, oy).scale(1 / curScale));
  return xform(cur, 0, 0, w, h, M2, true);
}

export type VectorMode = 'translate' | 'scale' | 'rasterize';

/** Largest canvas browsers reliably allocate (Chrome: 16384² pixels, 32767 per side). */
export const MAX_AREA = 16384 * 16384, MAX_SIDE = 32767;
export function sizeProblem(w: number, h: number): string | null {
  if (!(w >= 1 && h >= 1) || !Number.isFinite(w * h)) return 'Width and height must be at least 1 px';
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA) return `${Math.round(w)} × ${Math.round(h)} px is larger than the browser can hold (up to ${Math.round(MAX_AREA / 1e6)} megapixels)`;
  return null;
}

/** Applies a doc-space affine transform to every layer, the selection and guides. */
export function transformDoc(doc: Doc, label: string, newW: number, newH: number, M: DOMMatrix, vector: VectorMode, smooth = true): boolean {
  const why = sizeProblem(newW, newH);
  if (why) { app.toast(why, 'error'); return false; }
  doc.transact(label, () => {
    const each = (list: Layer[]) => {
      for (const l of list) {
        if (l.kind === 'group') { each(l.children); }
        else if (l.kind === 'text' || l.kind === 'shape') {
          if (vector === 'rasterize') { rasterize(l); l.canvas = resample(l.canvas, l.x, l.y, newW, newH, M, smooth); l.x = l.y = 0; }
          else if (vector === 'translate') {
            if (l.text) l.text = { ...l.text, x: l.text.x + M.e, y: l.text.y + M.f };
            if (l.shape) l.shape = { ...l.shape, x: l.shape.x + M.e, y: l.shape.y + M.f, points: l.shape.points.map(p => ({ x: p.x + M.e, y: p.y + M.f, ix: p.ix + M.e, iy: p.iy + M.f, ox: p.ox + M.e, oy: p.oy + M.f })) };
          } else {
            const kx = M.a, ky = M.d;
            if (l.text) l.text = { ...l.text, x: l.text.x * kx + M.e, y: l.text.y * ky + M.f, size: l.text.size * Math.sqrt(kx * ky) };
            if (l.shape) { const s = l.shape; l.shape = { ...s, x: s.x * kx + M.e, y: s.y * ky + M.f, w: s.w * kx, h: s.h * ky, strokeWidth: s.strokeWidth * Math.sqrt(kx * ky),
              points: s.points.map(p => ({ x: p.x * kx, y: p.y * ky, ix: p.ix * kx, iy: p.iy * ky, ox: p.ox * kx, oy: p.oy * ky })) }; }
          }
          if ((l.kind as string) !== 'raster') refreshVector(l, newW, newH);
        } else if (l.kind === 'raster') {
          l.canvas = resample(l.canvas, l.x, l.y, newW, newH, M, smooth); l.x = 0; l.y = 0;
        }
        if (l.mask) l.mask = resample(l.mask, 0, 0, newW, newH, M, smooth);
        bump(l);
      }
    };
    each(doc.layers);
    if (doc.selection) doc.selection = resample(doc.selection, 0, 0, newW, newH, M, smooth);
    const mapH = (v: number) => M.transformPoint(new DOMPoint(0, v)).y, mapV = (v: number) => M.transformPoint(new DOMPoint(v, 0)).x;
    if (M.b === 0 && M.c === 0) { doc.guidesH = doc.guidesH.map(mapH); doc.guidesV = doc.guidesV.map(mapV); } else { doc.guidesH = []; doc.guidesV = []; }
    doc.w = newW; doc.h = newH;
  });
  doc.events.emit('resize');
  return true;
}

export function resizeImage(doc: Doc, w: number, h: number, smooth = true) {
  transformDoc(doc, 'Image Size', w, h, new DOMMatrix().scale(w / doc.w, h / doc.h), 'scale', smooth);
}
export function resizeCanvas(doc: Doc, w: number, h: number, ax: number, ay: number) {
  // ax/ay in {0,0.5,1}
  const dx = Math.round((w - doc.w) * ax), dy = Math.round((h - doc.h) * ay);
  transformDoc(doc, 'Canvas Size', w, h, new DOMMatrix().translate(dx, dy), 'translate');
}
export function cropDoc(doc: Doc, r: Rect, label = 'Crop') {
  const x = Math.round(r.x), y = Math.round(r.y), w = Math.max(1, Math.round(r.w)), h = Math.max(1, Math.round(r.h));
  transformDoc(doc, label, w, h, new DOMMatrix().translate(-x, -y), 'translate');
}
export function rotateDoc(doc: Doc, deg: number, expand = true) {
  const a = (deg * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  let w = doc.w, h = doc.h;
  if (expand) { w = Math.round(doc.w * c + doc.h * s); h = Math.round(doc.w * s + doc.h * c); }
  const M = new DOMMatrix().translate(w / 2, h / 2).rotate(deg).translate(-doc.w / 2, -doc.h / 2);
  const exact = Math.abs(deg % 90) < 1e-9;
  transformDoc(doc, `Rotate ${deg}°`, w, h, M, 'rasterize', !exact);
}
export function flipDoc(doc: Doc, horizontal: boolean) {
  const M = horizontal ? new DOMMatrix([-1, 0, 0, 1, doc.w, 0]) : new DOMMatrix([1, 0, 0, -1, 0, doc.h]);
  transformDoc(doc, horizontal ? 'Flip Canvas Horizontal' : 'Flip Canvas Vertical', doc.w, doc.h, M, 'rasterize', false);
}
/** Rotates the canvas then crops back to the original size (used by Straighten). */
export function straighten(doc: Doc, deg: number) {
  const a = (Math.abs(deg) * Math.PI) / 180;
  // largest axis-aligned rect with the original aspect inside the rotated image
  const W = doc.w, H = doc.h;
  const k = Math.min(W / (W * Math.cos(a) + H * Math.sin(a)), H / (W * Math.sin(a) + H * Math.cos(a)));
  const nw = Math.round(W * k), nh = Math.round(H * k);
  const M = new DOMMatrix().translate(nw / 2, nh / 2).rotate(deg).translate(-W / 2, -H / 2);
  transformDoc(doc, 'Straighten', nw, nh, M, 'rasterize', true);
}

export function rasterize(l: Layer) {
  if (l.kind !== 'text' && l.kind !== 'shape') return;
  l.kind = 'raster'; l.text = null; l.shape = null; bump(l);
}

/** Flip/rotate the active layer only. */
export function transformLayer(doc: Doc, l: Layer, label: string, fn: (b: Rect) => DOMMatrix) {
  if (l.kind === 'group' || l.kind === 'adjustment') { app.toast('Select a pixel, text or shape layer', 'error'); return; }
  const b = alphaBounds(l.canvas);
  if (!b) return; // nothing to flip or rotate (and don't rasterize a text layer for nothing)
  doc.transact(label, () => {
    rasterize(l);
    const db = { x: b.x + l.x, y: b.y + l.y, w: b.w, h: b.h };
    const M = fn(db);
    l.canvas = xform(l.canvas, l.x, l.y, doc.w, doc.h, M, true);
    l.x = l.y = 0;
    bump(l);
  });
}
export const flipLayer = (doc: Doc, l: Layer, h: boolean) => transformLayer(doc, l, h ? 'Flip Horizontal' : 'Flip Vertical', b =>
  h ? new DOMMatrix([-1, 0, 0, 1, 2 * b.x + b.w, 0]) : new DOMMatrix([1, 0, 0, -1, 0, 2 * b.y + b.h]));
export const rotateLayer = (doc: Doc, l: Layer, deg: number) => transformLayer(doc, l, `Rotate ${deg}°`, b =>
  new DOMMatrix().translate(b.x + b.w / 2, b.y + b.h / 2).rotate(deg).translate(-(b.x + b.w / 2), -(b.y + b.h / 2)));

export function mergeDown(doc: Doc) {
  const l = doc.active; if (!l) return;
  const list = doc.parentList(l.id)!, i = list.indexOf(l);
  const below = list[i - 1];
  if (!below) { app.toast('There is no layer below to merge into', 'error'); return; }
  if (below.kind === 'adjustment' || below.kind === 'group') { app.toast('Can’t merge into a group or adjustment layer', 'error'); return; }
  if (!below.visible) { app.toast('The layer below is hidden. Show it before merging.', 'error'); return; }
  // layers clipped to the merged layer go with it, so they keep clipping to the same pixels
  const clipped: Layer[] = [];
  if (!l.clip) for (let j = i + 1; j < list.length && list[j].clip; j++) clipped.push(list[j]);
  doc.transact('Merge Down', () => {
    const base = createCanvas(doc.w, doc.h);
    // opacity is baked in; the blend mode stays on the merged layer, so render the lower one with normal blending
    const plain = { ...below, clip: false, blend: 'source-over' as GlobalCompositeOperation };
    if (l.clip) renderList(doc, [plain, l], base, {});
    else { renderList(doc, [plain], base, {}); renderList(doc, [{ ...l, clip: false }, ...clipped], base, {}); }
    for (const c of clipped) list.splice(list.indexOf(c), 1);
    below.kind = 'raster'; below.text = null; below.shape = null; below.canvas = base; below.x = below.y = 0;
    below.mask = null; below.styles = null; below.opacity = 1;
    bump(below);
    list.splice(i, 1);
    doc.activeId = below.id;
  });
}
export function mergeVisible(doc: Doc) {
  doc.transact('Merge Visible', () => {
    const c = compositeNew(doc);
    const l = newLayer('raster', doc.w, doc.h, 'Merged');
    l.canvas = c;
    const keep = doc.layers.filter(x => !x.visible);
    doc.layers = [...keep, l];
    doc.activeId = l.id;
  });
}
export function flatten(doc: Doc) {
  doc.transact('Flatten Image', () => {
    const c = createCanvas(doc.w, doc.h), x = ctx2d(c);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, doc.w, doc.h);
    x.drawImage(compositeNew(doc), 0, 0);
    const l = newLayer('raster', doc.w, doc.h, 'Background');
    l.canvas = c;
    doc.layers = [l]; doc.activeId = l.id;
  });
}
export function trimToContent(doc: Doc) {
  const b = alphaBounds(compositeNew(doc));
  if (!b) return;
  cropDoc(doc, b, 'Trim');
}
export { renderLayerAlone };
