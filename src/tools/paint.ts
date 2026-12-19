import { app } from '../core/app';
import { bump, hasStyles, type Doc, type Layer } from '../core/doc';
import { cannotPaint, commitStroke, paintTarget, clipToSelection } from '../core/edit';
import { PixelCommand } from '../core/history';
import { type Canvas, type Rect, createCanvas, ctx2d, hexToRgb, rectUnion, el, rectIntersect } from '../core/util';
import { view } from '../render/view';
import { renderLayerAlone, compositeNew } from '../render/composite';
import { slider, select, checkbox, sep } from '../ui/controls';
import { ICONS } from '../ui/icons';
import type { PointerInfo, Tool } from './tool';

export interface BrushOpts { size: number; hardness: number; opacity: number; flow: number; spacing: number; pressure: boolean; }
const mk = (size: number, hardness = 0.8): BrushOpts => ({ size, hardness, opacity: 1, flow: 1, spacing: 0.12, pressure: true });

export const brushOpts = mk(24);
export const pencilOpts = mk(1, 1);
export const eraserOpts = mk(40);
export const cloneOpts = { ...mk(60, 0.5), aligned: true, sample: 'layer' as 'layer' | 'all' };
export const healOpts = { ...mk(40, 0.5), aligned: true, sample: 'layer' as 'layer' | 'all' };
export const spotOpts = { ...mk(30, 0.6) };
export const dodgeOpts = { ...mk(60, 0.3), exposure: 0.35, range: 'midtones' as 'shadows' | 'midtones' | 'highlights' };
export const burnOpts = { ...mk(60, 0.3), exposure: 0.35, range: 'midtones' as 'shadows' | 'midtones' | 'highlights' };
export const blurOpts = { ...mk(40, 0.4), strength: 0.5 };
export const sharpenOpts = { ...mk(40, 0.4), strength: 0.3 };
export const smudgeOpts = { ...mk(40, 0.4), strength: 0.6 };

export function brushOptionsUI(o: BrushOpts, extra: HTMLElement[] = [], showOpacity = true) {
  return el('div', { class: 'opts' },
    slider('Size', o, 'size', 1, 1000, 1, () => view.request(), 'px'),
    slider('Hardness', o, 'hardness', 0, 1, 0.01),
    showOpacity ? slider('Opacity', o, 'opacity', 0.01, 1, 0.01) : null,
    showOpacity ? slider('Flow', o, 'flow', 0.01, 1, 0.01) : null,
    checkbox('Pen pressure', o, 'pressure'),
    ...extra);
}

/** Builds a dab: radial alpha falloff in the given color. */
function makeDab(size: number, hardness: number, color: string, alpha: number, aliased = false): Canvas {
  const d = Math.max(1, Math.ceil(size));
  const c = createCanvas(d, d), x = ctx2d(c);
  const r = size / 2;
  if (aliased) {
    const { r: R, g: G, b: B } = hexToRgb(color);
    const img = x.createImageData(d, d);
    for (let yy = 0; yy < d; yy++) for (let xx = 0; xx < d; xx++) {
      if (d <= 2 || Math.hypot(xx + 0.5 - d / 2, yy + 0.5 - d / 2) <= r) {
        const i = (yy * d + xx) * 4; img.data[i] = R; img.data[i + 1] = G; img.data[i + 2] = B; img.data[i + 3] = 255 * alpha;
      }
    }
    x.putImageData(img, 0, 0);
    return c;
  }
  const { r: R, g: G, b: B } = hexToRgb(color);
  const g = x.createRadialGradient(d / 2, d / 2, 0, d / 2, d / 2, r);
  const h = Math.min(0.99, hardness);
  g.addColorStop(0, `rgba(${R},${G},${B},${alpha})`);
  g.addColorStop(h, `rgba(${R},${G},${B},${alpha})`);
  // smooth falloff
  for (let k = 1; k <= 4; k++) { const t = h + (1 - h) * (k / 5); const a = alpha * Math.pow(1 - k / 5, 1.6); g.addColorStop(t, `rgba(${R},${G},${B},${a})`); }
  g.addColorStop(1, `rgba(${R},${G},${B},0)`);
  x.fillStyle = g; x.fillRect(0, 0, d, d);
  return c;
}

function lum(hex: string) { const c = hexToRgb(hex); return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; }

/** Walks a polyline emitting points at fixed spacing. */
class Spacer {
  last: { x: number; y: number; p: number } | null = null;
  carry = 0;
  step(x: number, y: number, p: number, spacing: number, emit: (x: number, y: number, p: number) => void) {
    if (!this.last) { this.last = { x, y, p }; emit(x, y, p); return; }
    const dx = x - this.last.x, dy = y - this.last.y, dist = Math.hypot(dx, dy);
    if (dist === 0) return;
    let t = spacing - this.carry;
    while (t <= dist) {
      const k = t / dist;
      emit(this.last.x + dx * k, this.last.y + dy * k, this.last.p + (p - this.last.p) * k);
      t += spacing;
    }
    this.carry = dist - (t - spacing);
    this.last = { x, y, p };
  }
}

let lastStrokeEnd: { x: number; y: number } | null = null;

// ------------------------------------------------------------------
// Buffer brushes (brush, pencil, eraser, clone, heal, spot heal)
// ------------------------------------------------------------------
type DabFn = (buf: CanvasRenderingContext2D, x: number, y: number, size: number) => void;

abstract class BufferBrush implements Tool {
  abstract id: string; abstract label: string; abstract icon: string; group = 'paint';
  key?: string;
  abstract o: BrushOpts;
  protected doc!: Doc; protected layer!: Layer;
  protected buf: Canvas | null = null; protected dirty: Rect | null = null;
  protected spacer = new Spacer();
  protected aliased = false;
  brushRadius = () => this.o.size / 2;

  /** color + composite op for this stroke */
  protected abstract style(target: 'pixels' | 'mask'): { color: string; op: GlobalCompositeOperation };
  protected dabFn(): DabFn | null { return null; }
  protected beginStroke(_p: PointerInfo): boolean { return true; }
  protected endStroke(): void {
    commitStroke(this.doc, view.live!, this.dirty, this.label);
  }
  private dabCache: { key: string; c: Canvas } | null = null;
  protected dab(size: number, color: string): Canvas {
    const key = `${Math.round(size * 4)}|${this.o.hardness}|${color}|${this.o.flow}|${this.aliased}`;
    if (this.dabCache?.key === key) return this.dabCache.c;
    const c = makeDab(size, this.o.hardness, color, this.o.flow, this.aliased);
    this.dabCache = { key, c };
    return c;
  }

  down(p: PointerInfo) {
    const doc = app.doc!; const l = doc.active;
    const target = paintTarget(doc);
    const why = cannotPaint(doc, l, target);
    if (why) { app.toast(why, 'error'); return; }
    this.doc = doc; this.layer = l!;
    if (!this.beginStroke(p)) return;
    this.buf = createCanvas(doc.w, doc.h);
    const st = this.style(target);
    view.live = { layerId: l!.id, target, canvas: this.buf, alpha: this.o.opacity, op: st.op };
    this.dirty = null;
    this.spacer = new Spacer();
    const bx = ctx2d(this.buf);
    const fn = this.dabFn() || ((b, x, y, size) => { const d = this.dab(size, st.color); b.drawImage(d, Math.round(x - d.width / 2), Math.round(y - d.height / 2)); });
    (this as any)._fn = fn; (this as any)._bx = bx;
    if (p.shift && lastStrokeEnd) { this.addPoint(lastStrokeEnd.x, lastStrokeEnd.y, 1); }
    this.addPoint(p.x, p.y, p.pressure);
  }
  protected addPoint(x: number, y: number, pressure: number) {
    const fn: DabFn = (this as any)._fn, bx: CanvasRenderingContext2D = (this as any)._bx;
    const spacing = Math.max(this.aliased ? 0.5 : 1, this.o.size * this.o.spacing);
    let frame = null as Rect | null;
    this.spacer.step(x, y, pressure, spacing, (dx, dy, pr) => {
      const size = Math.max(1, this.o.pressure ? this.o.size * pr : this.o.size);
      fn(bx, dx, dy, size);
      frame = rectUnion(frame, { x: dx - size / 2 - 2, y: dy - size / 2 - 2, w: size + 4, h: size + 4 });
    });
    if (!frame) return;
    this.dirty = rectUnion(this.dirty, frame);
    view.invalidate(frame); // only the new dabs changed the live composite
  }
  move(p: PointerInfo) { if (this.buf) this.addPoint(p.x, p.y, p.pressure); }
  up(p: PointerInfo) {
    if (!this.buf) return;
    this.endStroke();
    lastStrokeEnd = { x: p.x, y: p.y };
    view.live = null; this.buf = null;
    // styles reach past the stroke, so a styled layer needs a full re-render
    view.invalidate(this.dirty && !hasStyles(this.layer) ? this.dirty : undefined);
  }
  options() { return brushOptionsUI(this.o); }
}

export class BrushTool extends BufferBrush {
  id = 'brush'; label = 'Brush'; icon = ICONS.brush; key = 'B'; o = brushOpts;
  protected style(t: 'pixels' | 'mask') {
    if (t === 'mask') return lum(app.fg) >= 128 ? { color: '#000000', op: 'source-over' as const } : { color: '#000000', op: 'destination-out' as const };
    return { color: app.fg, op: 'source-over' as const };
  }
}
export class PencilTool extends BrushTool {
  id = 'pencil'; label = 'Pencil'; icon = ICONS.pencil; o = pencilOpts; aliased = true;
  options() { return el('div', { class: 'opts' }, slider('Size', this.o, 'size', 1, 500, 1, () => view.request(), 'px'), slider('Opacity', this.o, 'opacity', 0.01, 1, 0.01), checkbox('Pen pressure', this.o, 'pressure')); }
}
export class EraserTool extends BufferBrush {
  id = 'eraser'; label = 'Eraser'; icon = ICONS.eraser; key = 'E'; o = eraserOpts;
  protected style(t: 'pixels' | 'mask') {
    if (t === 'mask') return { color: '#000000', op: 'source-over' as const }; // erasing a mask reveals
    return { color: '#000000', op: 'destination-out' as const };
  }
}

/** Snapshot of what clone/heal samples from, in doc space. */
function sampleSource(doc: Doc, l: Layer, mode: 'layer' | 'all'): Canvas {
  return mode === 'all' ? compositeNew(doc) : renderLayerAlone(doc, { ...l, mask: null, styles: null, opacity: 1 } as Layer);
}

export class CloneTool extends BufferBrush {
  id = 'clone'; label = 'Clone Stamp'; icon = ICONS.clone; key = 'S'; o: any = cloneOpts;
  src: { x: number; y: number } | null = null;
  offset: { x: number; y: number } | null = null;
  snap: Canvas | null = null;
  tmp = createCanvas(1, 1);
  cursorPos: { x: number; y: number } | null = null;
  protected style() { return { color: '#000000', op: 'source-over' as const }; }
  protected beginStroke(p: PointerInfo) {
    if (p.alt) { this.src = { x: p.x, y: p.y }; this.offset = null; app.toast('Source set. Now paint where you want to copy to.'); return false; }
    if (!this.src) { app.toast('Alt-click (Option-click) to set the source point first', 'error'); return false; }
    if (!this.offset || !this.o.aligned) this.offset = { x: this.src.x - p.x, y: this.src.y - p.y };
    this.snap = sampleSource(this.doc, this.layer, this.o.sample);
    return true;
  }
  protected dabFn(): DabFn {
    return (b, x, y, size) => {
      const d = this.dab(size, '#000000');
      const w = d.width, h = d.height;
      if (this.tmp.width !== w || this.tmp.height !== h) { this.tmp.width = w; this.tmp.height = h; }
      const t = ctx2d(this.tmp);
      t.globalCompositeOperation = 'copy';
      const x0 = Math.round(x - w / 2), y0 = Math.round(y - h / 2);
      t.drawImage(this.snap!, -(x0 + this.offset!.x), -(y0 + this.offset!.y));
      t.globalCompositeOperation = 'destination-in'; t.drawImage(d, 0, 0);
      t.globalCompositeOperation = 'source-over';
      b.drawImage(this.tmp, x0, y0);
    };
  }
  hover(p: PointerInfo) { this.cursorPos = { x: p.x, y: p.y }; }
  move(p: PointerInfo) { this.cursorPos = { x: p.x, y: p.y }; super.move(p); }
  overlay(c: CanvasRenderingContext2D) {
    let sp: { x: number; y: number } | null = null;
    if (this.offset && this.cursorPos) sp = { x: this.cursorPos.x + this.offset.x, y: this.cursorPos.y + this.offset.y };
    else if (this.src) sp = this.src;
    if (!sp) return;
    const s = view.toScreen(sp.x, sp.y);
    c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath();
    c.moveTo(s.x - 8, s.y); c.lineTo(s.x + 8, s.y); c.moveTo(s.x, s.y - 8); c.lineTo(s.x, s.y + 8); c.stroke();
    c.strokeStyle = '#000'; c.lineWidth = 0.75; c.stroke();
  }
  options() {
    return brushOptionsUI(this.o, [sep(), checkbox('Aligned', this.o, 'aligned'), select('Sample', this.o, 'sample', [['Current layer', 'layer'], ['All layers', 'all']]),
      el('span', { class: 'hint' }, 'Alt-click to set source')]);
  }
}

// ---- seamless healing (membrane interpolation of the boundary difference) ----
export function healRegion(dest: ImageData, src: ImageData, mask: Uint8ClampedArray, iterations = 200): ImageData {
  const w = dest.width, h = dest.height, n = w * h;
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = mask[i] > 8 ? 1 : 0;
  const out = new ImageData(new Uint8ClampedArray(dest.data), w, h);
  for (let ch = 0; ch < 3; ch++) {
    const diff = new Float32Array(n);
    let sum = 0, cnt = 0;
    for (let i = 0; i < n; i++) if (!inside[i]) { diff[i] = dest.data[i * 4 + ch] - src.data[i * 4 + ch]; }
    // initial guess = mean of boundary diffs
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (inside[i]) continue;
      if ((x > 0 && inside[i - 1]) || (x < w - 1 && inside[i + 1]) || (y > 0 && inside[i - w]) || (y < h - 1 && inside[i + w])) { sum += diff[i]; cnt++; }
    }
    const mean = cnt ? sum / cnt : 0;
    for (let i = 0; i < n; i++) if (inside[i]) diff[i] = mean;
    const om = 1.9;
    for (let it = 0; it < iterations; it++) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x; if (!inside[i]) continue;
        const a = x > 0 ? diff[i - 1] : diff[i], b = x < w - 1 ? diff[i + 1] : diff[i];
        const c = y > 0 ? diff[i - w] : diff[i], d = y < h - 1 ? diff[i + w] : diff[i];
        diff[i] += om * ((a + b + c + d) / 4 - diff[i]);
      }
    }
    for (let i = 0; i < n; i++) if (inside[i]) {
      const k = mask[i] / 255, v = src.data[i * 4 + ch] + diff[i];
      out.data[i * 4 + ch] = dest.data[i * 4 + ch] + (v - dest.data[i * 4 + ch]) * k;
    }
  }
  for (let i = 0; i < n; i++) if (inside[i]) { const k = mask[i] / 255; out.data[i * 4 + 3] = dest.data[i * 4 + 3] + (src.data[i * 4 + 3] - dest.data[i * 4 + 3]) * k; }
  return out;
}

/** Applies a heal: copies `snap` shifted by offset into region, blended seamlessly, and records undo. */
function healCommit(doc: Doc, l: Layer, region: Rect, maskCanvas: Canvas, snap: Canvas, off: { x: number; y: number }, label: string) {
  const pad = 3;
  const r = rectIntersect({ x: Math.floor(region.x) - pad, y: Math.floor(region.y) - pad, w: Math.ceil(region.w) + pad * 2, h: Math.ceil(region.h) + pad * 2 }, { x: 0, y: 0, w: doc.w, h: doc.h });
  if (!r) return;
  const lx = r.x - l.x, ly = r.y - l.y;
  const lc = ctx2d(l.canvas);
  const dest = lc.getImageData(lx, ly, r.w, r.h);
  const sc = createCanvas(r.w, r.h); ctx2d(sc).drawImage(snap, -(r.x + off.x), -(r.y + off.y));
  const src = ctx2d(sc).getImageData(0, 0, r.w, r.h);
  const mc = createCanvas(r.w, r.h); ctx2d(mc).drawImage(maskCanvas, -r.x, -r.y);
  const md = ctx2d(mc).getImageData(0, 0, r.w, r.h).data;
  const mask = new Uint8ClampedArray(r.w * r.h);
  for (let i = 0; i < mask.length; i++) mask[i] = md[i * 4 + 3];
  const iters = Math.min(400, Math.max(60, Math.round(Math.max(r.w, r.h) * 1.5)));
  const out = healRegion(dest, src, mask, iters);
  lc.putImageData(out, lx, ly);
  bump(l);
  doc.history.push(new PixelCommand(label, l, 'pixels', { x: lx, y: ly, w: r.w, h: r.h }, dest, out));
  doc.events.emit('change'); doc.events.emit('layers');
}

export class HealTool extends CloneTool {
  id = 'heal'; label = 'Healing Brush'; icon = ICONS.heal; key = 'J'; o: any = healOpts;
  protected endStroke() {
    if (!this.dirty || !this.buf) return;
    clipToSelection(this.doc, this.buf);
    healCommit(this.doc, this.layer, this.dirty, this.buf, this.snap!, this.offset!, this.label);
  }
  protected beginStroke(p: PointerInfo) {
    if (paintTarget(app.doc!) === 'mask') { app.toast('Healing works on pixels, not masks', 'error'); return false; }
    return super.beginStroke(p);
  }
}

export class SpotHealTool extends BufferBrush {
  id = 'spotHeal'; label = 'Spot Healing'; icon = ICONS.spotHeal; key = 'J'; o: any = spotOpts;
  protected style() { return { color: '#ff3b6b', op: 'source-over' as const }; }
  protected beginStroke() {
    if (paintTarget(app.doc!) === 'mask') { app.toast('Healing works on pixels, not masks', 'error'); return false; }
    return true;
  }
  down(p: PointerInfo) { super.down(p); if (view.live) view.live.alpha = 0.45; }
  protected endStroke() {
    const doc = this.doc, l = this.layer, r = this.dirty, buf = this.buf;
    if (!r || !buf) return;
    clipToSelection(doc, buf);
    const snap = renderLayerAlone(doc, { ...l, mask: null, styles: null, opacity: 1 } as Layer);
    // pick a nearby source patch whose surrounding ring best matches
    const sd = ctx2d(snap).getImageData(0, 0, doc.w, doc.h).data;
    const md = ctx2d(buf).getImageData(0, 0, doc.w, doc.h).data;
    const ring: number[] = [];
    const rx0 = Math.max(1, Math.floor(r.x)), ry0 = Math.max(1, Math.floor(r.y));
    const rx1 = Math.min(doc.w - 2, Math.ceil(r.x + r.w)), ry1 = Math.min(doc.h - 2, Math.ceil(r.y + r.h));
    const step = Math.max(1, Math.floor(Math.max(r.w, r.h) / 40));
    for (let y = ry0; y <= ry1; y += step) for (let x = rx0; x <= rx1; x += step) {
      const i = y * doc.w + x;
      if (md[i * 4 + 3] === 0) ring.push(i);
    }
    const inner: number[] = [];
    for (let y = ry0; y <= ry1; y += step) for (let x = rx0; x <= rx1; x += step) { const i = y * doc.w + x; if (md[i * 4 + 3] > 0) inner.push(i); }
    const D = Math.max(r.w, r.h) * 1.1;
    let best = { x: D, y: 0 }, bestScore = Infinity;
    for (let k = 0; k < 16; k++) for (const f of [1, 1.6]) {
      const a = (k / 16) * Math.PI * 2, ox = Math.round(Math.cos(a) * D * f), oy = Math.round(Math.sin(a) * D * f);
      if (r.x + ox < 0 || r.y + oy < 0 || r.x + r.w + ox > doc.w || r.y + r.h + oy > doc.h) continue;
      let score = 0;
      const shift = oy * doc.w + ox;
      for (const i of inner) { // source interior should resemble surroundings (texture), measured vs ring mean later
        const j = (i + shift) * 4; score += Math.abs(sd[j + 3] - 255) * 0.5;
      }
      for (const i of ring) { const j = (i + shift) * 4, q = i * 4; score += Math.abs(sd[j] - sd[q]) + Math.abs(sd[j + 1] - sd[q + 1]) + Math.abs(sd[j + 2] - sd[q + 2]); }
      if (score < bestScore) { bestScore = score; best = { x: ox, y: oy }; }
    }
    // feather mask slightly
    const fm = createCanvas(doc.w, doc.h), fx = ctx2d(fm);
    fx.drawImage(buf, 0, 0); fx.globalCompositeOperation = 'source-in'; fx.fillStyle = '#000'; fx.fillRect(0, 0, doc.w, doc.h);
    healCommit(doc, l, r, fm, snap, best, this.label);
  }
}

// ------------------------------------------------------------------
// Direct pixel brushes (dodge, burn, blur, sharpen, smudge)
// ------------------------------------------------------------------
abstract class DirectBrush implements Tool {
  abstract id: string; abstract label: string; abstract icon: string; group = 'retouch'; key?: string;
  abstract o: BrushOpts & { strength?: number; exposure?: number };
  protected doc!: Doc; protected l!: Layer;
  protected work: ImageData | null = null;
  protected before: ImageData | null = null;
  protected sel: Uint8ClampedArray | null = null;
  protected dirty: Rect | null = null;
  protected spacer = new Spacer();
  brushRadius = () => this.o.size / 2;
  protected abstract apply(d: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, weight: (x: number, y: number) => number): void;
  protected start(_x: number, _y: number) {}

  down(p: PointerInfo) {
    const doc = app.doc!, l = doc.active;
    const why = cannotPaint(doc, l, 'pixels');
    if (why) { app.toast(why, 'error'); return; }
    if (doc.editMask) { app.toast('This tool works on layer pixels, not masks', 'error'); return; }
    this.doc = doc; this.l = l!;
    const c = ctx2d(l!.canvas);
    this.work = c.getImageData(0, 0, l!.canvas.width, l!.canvas.height);
    this.before = new ImageData(new Uint8ClampedArray(this.work.data), this.work.width, this.work.height);
    this.sel = null;
    if (doc.selection) {
      const sc = createCanvas(l!.canvas.width, l!.canvas.height); ctx2d(sc).drawImage(doc.selection, -l!.x, -l!.y);
      this.sel = ctx2d(sc).getImageData(0, 0, sc.width, sc.height).data;
    }
    this.dirty = null; this.spacer = new Spacer();
    this.start(p.x - l!.x, p.y - l!.y);
    this.add(p);
  }
  private add(p: PointerInfo) {
    const l = this.l, W = this.work!.width, H = this.work!.height;
    let frame = null as Rect | null;
    this.spacer.step(p.x, p.y, p.pressure, Math.max(1, this.o.size * 0.1), (x, y, pr) => {
      const size = this.o.pressure ? this.o.size * pr : this.o.size, r = size / 2;
      const cx = x - l.x, cy = y - l.y;
      const x0 = Math.max(0, Math.floor(cx - r)), y0 = Math.max(0, Math.floor(cy - r));
      const x1 = Math.min(W - 1, Math.ceil(cx + r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
      if (x1 < x0 || y1 < y0) return;
      const hard = Math.min(0.99, this.o.hardness), sel = this.sel;
      const weight = (px: number, py: number) => {
        const dd = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) / r;
        if (dd >= 1) return 0;
        let wv = dd <= hard ? 1 : 1 - (dd - hard) / (1 - hard);
        if (sel) wv *= sel[(py * W + px) * 4 + 3] / 255;
        return wv;
      };
      this.apply(this.work!.data, W, x0, y0, x1, y1, weight);
      const rect = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
      ctx2d(l.canvas).putImageData(this.work!, 0, 0, rect.x, rect.y, rect.w, rect.h);
      this.dirty = rectUnion(this.dirty, rect);
      frame = rectUnion(frame, rect);
    });
    bump(l);
    // frame is layer-local; styles reach past the edit, so styled layers re-render fully
    view.invalidate(frame && !hasStyles(l) ? { x: frame.x + l.x, y: frame.y + l.y, w: frame.w, h: frame.h } : undefined);
  }
  move(p: PointerInfo) { if (this.work) this.add(p); }
  up() {
    if (!this.work || !this.dirty) { this.work = null; return; }
    const r = this.dirty, W = this.work.width;
    const slice = (img: ImageData) => {
      const out = new ImageData(r.w, r.h);
      for (let y = 0; y < r.h; y++) out.data.set(img.data.subarray(((r.y + y) * W + r.x) * 4, ((r.y + y) * W + r.x + r.w) * 4), y * r.w * 4);
      return out;
    };
    this.doc.history.push(new PixelCommand(this.label, this.l, 'pixels', r, slice(this.before!), slice(this.work)));
    this.doc.events.emit('layers');
    this.work = null; this.before = null;
  }
  options() { return brushOptionsUI(this.o, [sep(), slider(this.o.exposure !== undefined ? 'Exposure' : 'Strength', this.o, this.o.exposure !== undefined ? 'exposure' : 'strength', 0.01, 1, 0.01)], false); }
}

function toneWeight(range: string, v: number) {
  const t = v / 255;
  if (range === 'shadows') return Math.max(0, 1 - t * 1.6);
  if (range === 'highlights') return Math.max(0, (t - 0.375) * 1.6);
  return 1 - Math.abs(t - 0.5) * 1.4;
}
export class DodgeTool extends DirectBrush {
  id = 'dodge'; label = 'Dodge'; icon = ICONS.dodge; key = 'O'; o: any = dodgeOpts;
  protected apply(d: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, wt: (x: number, y: number) => number) {
    const ex = this.o.exposure! * 0.12;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = wt(x, y); if (!k) continue; const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) { const v = d[i + c]; d[i + c] = v + (255 - v) * ex * k * toneWeight(this.o.range, v); }
    }
  }
  options() { return brushOptionsUI(this.o, [sep(), select('Range', this.o, 'range', [['Shadows', 'shadows'], ['Midtones', 'midtones'], ['Highlights', 'highlights']]), slider('Exposure', this.o, 'exposure', 0.01, 1, 0.01)], false); }
}
export class BurnTool extends DodgeTool {
  id = 'burn'; label = 'Burn'; icon = ICONS.burn; o: any = burnOpts;
  protected apply(d: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, wt: (x: number, y: number) => number) {
    const ex = this.o.exposure! * 0.12;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = wt(x, y); if (!k) continue; const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) { const v = d[i + c]; d[i + c] = v - v * ex * k * toneWeight(this.o.range, v); }
    }
  }
}
function neighborhoodAvg(d: Uint8ClampedArray, w: number, h: number, x: number, y: number, c: number) {
  let s = 0, n = 0;
  for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) { s += d[(yy * w + xx) * 4 + c]; n++; }
  return s / n;
}
export class BlurTool extends DirectBrush {
  id = 'blurTool'; label = 'Blur'; icon = ICONS.blur; key = 'R'; o: any = blurOpts;
  protected apply(d: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, wt: (x: number, y: number) => number) {
    const h = this.work!.height, src = d.slice((y0 > 0 ? y0 - 1 : 0) * w * 4, (Math.min(h - 1, y1 + 1) + 1) * w * 4), off = (y0 > 0 ? y0 - 1 : 0);
    const s = this.o.strength! * (this.id === 'blurTool' ? 0.6 : 0.5);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = wt(x, y) * s; if (!k) continue; const i = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) {
        const avg = neighborhoodAvg(src, w, src.length / 4 / w, x, y - off, c);
        const v = d[i + c];
        d[i + c] = this.id === 'blurTool' ? v + (avg - v) * k : (c === 3 ? v : v + (v - avg) * k * 2);
      }
    }
  }
}
export class SharpenTool extends BlurTool { id = 'sharpenTool'; label = 'Sharpen'; icon = ICONS.sharpen; o: any = sharpenOpts; }
export class SmudgeTool extends DirectBrush {
  id = 'smudge'; label = 'Smudge'; icon = ICONS.smudge; o: any = smudgeOpts;
  private pick: Float32Array | null = null; private pr = 0; private last: { x: number; y: number } | null = null;
  protected start(x: number, y: number) { this.pick = null; this.last = { x, y }; }
  protected apply(d: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, wt: (x: number, y: number) => number) {
    const size = x1 - x0 + 1, sizeY = y1 - y0 + 1;
    const cx = x0, cy = y0;
    const S = Math.max(size, sizeY);
    if (!this.pick || this.pr !== S) {
      this.pick = new Float32Array(S * S * 4); this.pr = S;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const sx = Math.min(w - 1, cx + x), sy = Math.min(this.work!.height - 1, cy + y), i = (sy * w + sx) * 4, o = (y * S + x) * 4;
        this.pick[o] = d[i]; this.pick[o + 1] = d[i + 1]; this.pick[o + 2] = d[i + 2]; this.pick[o + 3] = d[i + 3];
      }
      return;
    }
    const st = this.o.strength!;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = wt(x, y) * st; const i = (y * w + x) * 4, o = ((y - y0) * S + (x - x0)) * 4;
      if (o + 3 >= this.pick.length) continue;
      for (let c = 0; c < 4; c++) {
        const v = d[i + c] + (this.pick[o + c] - d[i + c]) * k;
        d[i + c] = v;
        this.pick[o + c] = this.pick[o + c] + (v - this.pick[o + c]) * (1 - st * 0.9);
      }
    }
  }
}
