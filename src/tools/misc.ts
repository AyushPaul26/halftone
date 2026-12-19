import { app } from '../core/app';
import { type Layer, bump, refreshVector } from '../core/doc';
import { cannotPaint, commitStroke, paintTarget, pixelEdit, clipToSelection } from '../core/edit';
import { cropDoc, straighten } from '../core/docops';
import { magicWand } from '../core/selection';
import { type Canvas, createCanvas, ctx2d, el, hexToRgb, normRect, type Rect, rgbToHex, clamp } from '../core/util';
import { compositeNew, renderLayerAlone } from '../render/composite';
import { view } from '../render/view';
import { button, checkbox, segmented, select, slider } from '../ui/controls';
import { ICONS } from '../ui/icons';
import type { PointerInfo, Tool } from './tool';

// ---------------- Move ----------------
export const moveOpts = { autoSelect: false };

function hitLayer(x: number, y: number): Layer | null {
  const d = app.doc!;
  const all = d.all().filter(l => l.kind !== 'group' && l.kind !== 'adjustment' && d.isVisible(l)).reverse();
  for (const l of all) {
    const lx = Math.floor(x - l.x), ly = Math.floor(y - l.y);
    if (lx < 0 || ly < 0 || lx >= l.canvas.width || ly >= l.canvas.height) continue;
    if (ctx2d(l.canvas).getImageData(lx, ly, 1, 1).data[3] > 10) return l;
  }
  return null;
}

function descendants(l: Layer): Layer[] { return l.kind === 'group' ? l.children.flatMap(c => [c, ...descendants(c)]) : [l]; }

function offsetLayer(l: Layer, dx: number, dy: number, base: Map<Layer, any>) {
  const b = base.get(l);
  if (l.kind === 'text' && l.text) { l.text = { ...l.text, x: b.tx + dx, y: b.ty + dy }; refreshVector(l, app.doc!.w, app.doc!.h); }
  else if (l.kind === 'shape' && l.shape) {
    const s = b.shape; l.shape = { ...s, x: s.x + dx, y: s.y + dy, points: s.points.map((p: any) => ({ x: p.x + dx, y: p.y + dy, ix: p.ix + dx, iy: p.iy + dy, ox: p.ox + dx, oy: p.oy + dy })) };
    refreshVector(l, app.doc!.w, app.doc!.h);
  } else if (l.kind === 'raster') { l.x = b.x + dx; l.y = b.y + dy; bump(l); }
}

export class MoveTool implements Tool {
  id = 'move'; label = 'Move'; icon = ICONS.move; key = 'V'; group = 'move';
  private start: { x: number; y: number } | null = null;
  private targets: Layer[] = [];
  private base = new Map<Layer, any>();
  private before: any = null;
  private float: { layer: Layer; piece: Canvas; hole: Canvas; sel: Canvas } | null = null;
  private delta = { x: 0, y: 0 };
  cursor = () => 'move';
  down(p: PointerInfo) {
    const d = app.doc!;
    if (moveOpts.autoSelect || p.ctrl) { const h = hitLayer(p.x, p.y); if (h) { d.activeId = h.id; d.events.emit('layers'); } }
    const l = d.active; if (!l) return;
    if (l.locked) { app.toast('Layer is locked', 'error'); return; }
    this.start = { x: p.x, y: p.y }; this.delta = { x: 0, y: 0 };
    this.before = d.capture();
    if (d.selection && l.kind === 'raster') {
      const lc = renderLayerAlone(d, { ...l, mask: null, styles: null, opacity: 1, blend: 'source-over' } as Layer);
      const piece = createCanvas(d.w, d.h), px = ctx2d(piece);
      px.drawImage(lc, 0, 0); px.globalCompositeOperation = 'destination-in'; px.drawImage(d.selection, 0, 0);
      const hole = createCanvas(d.w, d.h), hx = ctx2d(hole);
      hx.drawImage(lc, 0, 0); if (!p.alt) { hx.globalCompositeOperation = 'destination-out'; hx.drawImage(d.selection, 0, 0); }
      this.float = { layer: l, piece, hole, sel: d.selection };
      this.updateFloat();
      return;
    }
    this.targets = descendants(l).filter(t => t.kind !== 'adjustment' && t.kind !== 'group');
    this.base.clear();
    for (const t of this.targets) this.base.set(t, { x: t.x, y: t.y, tx: t.text?.x, ty: t.text?.y, shape: t.shape });
  }
  private updateFloat() {
    const f = this.float!; const d = app.doc!;
    const comp = createCanvas(d.w, d.h), cx = ctx2d(comp);
    cx.drawImage(f.hole, 0, 0); cx.drawImage(f.piece, this.delta.x, this.delta.y);
    view.live = { layerId: f.layer.id, target: 'pixels', canvas: comp, alpha: 1, op: 'source-over', replace: comp, replaceX: 0, replaceY: 0 };
    view.invalidate();
  }
  move(p: PointerInfo) {
    if (!this.start) return;
    let dx = Math.round(p.x - this.start.x), dy = Math.round(p.y - this.start.y);
    if (p.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    this.delta = { x: dx, y: dy };
    if (this.float) { this.updateFloat(); return; }
    for (const t of this.targets) offsetLayer(t, dx, dy, this.base);
    view.invalidate();
  }
  up() {
    const d = app.doc!;
    if (!this.start) return;
    this.start = null;
    if (this.float) {
      const f = this.float; this.float = null;
      const comp = view.live!.replace!;
      view.live = null;
      if (this.delta.x || this.delta.y) {
        d.transact('Move Selection', () => {
          f.layer.canvas = comp; f.layer.x = 0; f.layer.y = 0; bump(f.layer);
          const s = createCanvas(d.w, d.h); ctx2d(s).drawImage(f.sel, this.delta.x, this.delta.y); d.selection = s;
        });
      }
      view.invalidate();
      return;
    }
    if (this.delta.x || this.delta.y) d.history.pushSnapshot('Move', this.before, d.capture());
    d.events.emit('layers'); d.events.emit('change');
  }
  keydown(e: KeyboardEvent) {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!k || !app.doc?.active) return false;
    const n = e.shiftKey ? 10 : 1;
    const d = app.doc, l = d.active!;
    d.transact('Nudge', () => {
      const ts = descendants(l).filter(t => t.kind !== 'adjustment' && t.kind !== 'group');
      const base = new Map<Layer, any>(); for (const t of ts) base.set(t, { x: t.x, y: t.y, tx: t.text?.x, ty: t.text?.y, shape: t.shape });
      for (const t of ts) offsetLayer(t, k[0] * n, k[1] * n, base);
    });
    return true;
  }
  options() { return el('div', { class: 'opts' }, checkbox('Auto-select layer', moveOpts, 'autoSelect'), el('span', { class: 'hint' }, 'Ctrl-click picks the layer under the cursor. Drag from the rulers to add guides.')); }
}

// ---------------- Crop ----------------
export const cropOpts = { ratio: 0 };
type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move' | 'new';
export class CropTool implements Tool {
  id = 'crop'; label = 'Crop'; icon = ICONS.crop; key = 'C'; group = 'crop';
  r: Rect | null = null; drag: { h: Handle; sx: number; sy: number; r: Rect } | null = null;
  cursor = () => 'crosshair';
  activate() { const d = app.doc; if (d && !this.r) this.r = { x: 0, y: 0, w: d.w, h: d.h }; view.request(); }
  deactivate() { this.r = null; }
  private handleAt(sx: number, sy: number): Handle {
    if (!this.r) return 'new';
    const a = view.toScreen(this.r.x, this.r.y), b = view.toScreen(this.r.x + this.r.w, this.r.y + this.r.h);
    const near = (v: number, t: number) => Math.abs(v - t) < 8;
    const inX = sx > a.x - 8 && sx < b.x + 8, inY = sy > a.y - 8 && sy < b.y + 8;
    const n = near(sy, a.y) && inX, s = near(sy, b.y) && inX, w = near(sx, a.x) && inY, e = near(sx, b.x) && inY;
    if (n && w) return 'nw'; if (n && e) return 'ne'; if (s && w) return 'sw'; if (s && e) return 'se';
    if (n) return 'n'; if (s) return 's'; if (w) return 'w'; if (e) return 'e';
    if (sx > a.x && sx < b.x && sy > a.y && sy < b.y) return 'move';
    return 'new';
  }
  down(p: PointerInfo) {
    const h = this.handleAt(p.sx, p.sy);
    this.drag = { h, sx: p.x, sy: p.y, r: this.r ? { ...this.r } : { x: p.x, y: p.y, w: 0, h: 0 } };
    if (h === 'new') this.r = { x: Math.round(p.x), y: Math.round(p.y), w: 0, h: 0 };
  }
  move(p: PointerInfo) {
    if (!this.drag) return;
    const { h, sx, sy, r } = this.drag;
    const dx = p.x - sx, dy = p.y - sy;
    let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
    if (h === 'new') { const q = normRect(sx, sy, p.x, p.y); x0 = q.x; y0 = q.y; x1 = q.x + q.w; y1 = q.y + q.h; }
    else if (h === 'move') { x0 += dx; x1 += dx; y0 += dy; y1 += dy; }
    else { if (h.includes('w')) x0 += dx; if (h.includes('e')) x1 += dx; if (h.includes('n')) y0 += dy; if (h.includes('s')) y1 += dy; }
    let nr = normRect(x0, y0, x1, y1);
    if (cropOpts.ratio > 0 && h !== 'move') nr = { ...nr, h: nr.w / cropOpts.ratio };
    this.r = { x: Math.round(nr.x), y: Math.round(nr.y), w: Math.round(nr.w), h: Math.round(nr.h) };
    view.request();
  }
  up() { this.drag = null; }
  hover(p: PointerInfo) {
    const h = this.handleAt(p.sx, p.sy);
    const cur: Record<string, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move', new: 'crosshair' };
    view.canvas.style.cursor = cur[h];
  }
  dblclick() { this.commit(); }
  commit() {
    const d = app.doc!; if (!this.r || this.r.w < 1 || this.r.h < 1) return;
    cropDoc(d, this.r);
    this.r = { x: 0, y: 0, w: d.w, h: d.h };
    view.fit();
  }
  keydown(e: KeyboardEvent) {
    if (e.key === 'Enter') { this.commit(); return true; }
    if (e.key === 'Escape') { const d = app.doc!; this.r = { x: 0, y: 0, w: d.w, h: d.h }; view.request(); return true; }
    return false;
  }
  overlay(c: CanvasRenderingContext2D) {
    if (!this.r) return;
    const a = view.toScreen(this.r.x, this.r.y), b = view.toScreen(this.r.x + this.r.w, this.r.y + this.r.h);
    c.fillStyle = 'rgba(0,0,0,.55)';
    c.beginPath(); c.rect(0, 0, view.cw, view.ch); c.rect(a.x, a.y, b.x - a.x, b.y - a.y); c.fill('evenodd');
    c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 1; c.beginPath();
    for (const k of [1 / 3, 2 / 3]) { const x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k; c.moveTo(x, a.y); c.lineTo(x, b.y); c.moveTo(a.x, y); c.lineTo(b.x, y); }
    c.stroke();
    c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    c.fillStyle = '#fff';
    for (const [x, y] of [[a.x, a.y], [b.x, a.y], [a.x, b.y], [b.x, b.y], [(a.x + b.x) / 2, a.y], [(a.x + b.x) / 2, b.y], [a.x, (a.y + b.y) / 2], [b.x, (a.y + b.y) / 2]]) c.fillRect(x - 4, y - 4, 8, 8);
    c.fillStyle = 'rgba(0,0,0,.7)'; c.fillRect(b.x + 8, b.y + 8, 80, 18);
    c.fillStyle = '#fff'; c.font = '11px system-ui'; c.fillText(`${this.r.w} × ${this.r.h}`, b.x + 13, b.y + 21);
  }
  options() {
    return el('div', { class: 'opts' },
      select('Ratio', cropOpts, 'ratio', [['Free', 0], ['1:1', 1], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9], ['3:4', 3 / 4], ['2:3', 2 / 3], ['9:16', 9 / 16]]),
      button('Crop', () => this.commit(), 'primary'),
      button('Reset', () => { const d = app.doc!; this.r = { x: 0, y: 0, w: d.w, h: d.h }; view.request(); }),
      el('span', { class: 'hint' }, 'Drag to set the area, Enter to crop'));
  }
}

export class StraightenTool implements Tool {
  id = 'straighten'; label = 'Straighten'; icon = ICONS.straighten; group = 'crop';
  a: { x: number; y: number } | null = null; b: { x: number; y: number } | null = null;
  cursor = () => 'crosshair';
  down(p: PointerInfo) { this.a = { x: p.x, y: p.y }; this.b = { ...this.a }; }
  move(p: PointerInfo) { this.b = { x: p.x, y: p.y }; view.request(); }
  up() {
    const { a, b } = this; this.a = this.b = null;
    if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y) < 4) return;
    let ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
    if (Math.abs(ang) > 45) ang = ang > 0 ? ang - 90 : ang + 90;
    if (Math.abs(ang) < 0.05) return;
    straighten(app.doc!, -ang);
    view.fit();
  }
  overlay(c: CanvasRenderingContext2D) {
    if (!this.a || !this.b) return;
    const a = view.toScreen(this.a.x, this.a.y), b = view.toScreen(this.b.x, this.b.y);
    c.strokeStyle = '#000'; c.lineWidth = 3; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.strokeStyle = '#ffd34d'; c.lineWidth = 1.5; c.stroke();
  }
  options() { return el('div', { class: 'opts' }, el('span', { class: 'hint' }, 'Draw a line along something that should be level or upright.')); }
}

// ---------------- Eyedropper ----------------
export const pickOpts = { size: 1, all: true };
export function pickColor(x: number, y: number, all = pickOpts.all, size = pickOpts.size): string | null {
  const d = app.doc!; const l = d.active;
  const src = all || !l ? compositeNew(d) : renderLayerAlone(d, l);
  const r = Math.floor(size / 2);
  const x0 = clamp(Math.floor(x) - r, 0, d.w - 1), y0 = clamp(Math.floor(y) - r, 0, d.h - 1);
  const w = Math.min(size, d.w - x0), h = Math.min(size, d.h - y0);
  const data = ctx2d(src).getImageData(x0, y0, w, h).data;
  let R = 0, G = 0, B = 0, A = 0;
  for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]; R += data[i] * a; G += data[i + 1] * a; B += data[i + 2] * a; A += a; }
  if (!A) return null;
  return rgbToHex(R / A, G / A, B / A);
}
export class EyedropperTool implements Tool {
  id = 'eyedropper'; label = 'Eyedropper'; icon = ICONS.eyedropper; key = 'I'; group = 'eyedropper';
  cursor = () => 'crosshair';
  down(p: PointerInfo) { this.pick(p); }
  move(p: PointerInfo) { this.pick(p); }
  private pick(p: PointerInfo) {
    if (p.x < 0 || p.y < 0 || p.x >= app.doc!.w || p.y >= app.doc!.h) return;
    const c = pickColor(p.x, p.y); if (!c) return;
    if (p.alt) app.setColors(undefined, c); else app.setColors(c);
  }
  options() { return el('div', { class: 'opts' }, select('Sample size', pickOpts, 'size', [['Point', 1], ['3×3 average', 3], ['5×5 average', 5], ['11×11 average', 11]]), checkbox('All layers', pickOpts, 'all'), el('span', { class: 'hint' }, 'Alt-click sets the background color')); }
}

// ---------------- Paint bucket ----------------
export const bucketOpts = { tolerance: 32, contiguous: true, all: false, opacity: 1 };
export class BucketTool implements Tool {
  id = 'bucket'; label = 'Paint Bucket'; icon = ICONS.bucket; key = 'G'; group = 'fill';
  cursor = () => 'crosshair';
  down(p: PointerInfo) {
    const d = app.doc!, l = d.active, target = paintTarget(d);
    const why = cannotPaint(d, l, target); if (why) { app.toast(why, 'error'); return; }
    const src = bucketOpts.all ? compositeNew(d) : target === 'mask' ? (() => { const c = createCanvas(d.w, d.h); ctx2d(c).drawImage(l!.mask!, 0, 0); return c; })() : renderLayerAlone(d, { ...l!, mask: null, styles: null } as Layer);
    const img = ctx2d(src).getImageData(0, 0, d.w, d.h);
    const m = magicWand(img, p.x, p.y, bucketOpts.tolerance, bucketOpts.contiguous, false);
    const fill = createCanvas(d.w, d.h), fx = ctx2d(fill);
    fx.drawImage(m, 0, 0); fx.globalCompositeOperation = 'source-in'; fx.fillStyle = target === 'mask' ? '#000' : app.fg; fx.fillRect(0, 0, d.w, d.h);
    clipToSelection(d, fill);
    const reveal = target !== 'mask' || hexToRgb(app.fg).r + hexToRgb(app.fg).g + hexToRgb(app.fg).b >= 384;
    pixelEdit(d, l!, target, { x: 0, y: 0, w: d.w, h: d.h }, 'Paint Bucket', x => {
      x.globalAlpha = bucketOpts.opacity;
      x.globalCompositeOperation = reveal ? (l!.lockAlpha && target === 'pixels' ? 'source-atop' : 'source-over') : 'destination-out';
      x.drawImage(fill, 0, 0);
    });
  }
  options() { return el('div', { class: 'opts' }, slider('Tolerance', bucketOpts, 'tolerance', 0, 255, 1), slider('Opacity', bucketOpts, 'opacity', 0.01, 1, 0.01), checkbox('Contiguous', bucketOpts, 'contiguous'), checkbox('Sample all layers', bucketOpts, 'all')); }
}

// ---------------- Gradient ----------------
export const gradOpts = { type: 'linear' as 'linear' | 'radial' | 'reflected' | 'angle', mode: 'fgbg' as 'fgbg' | 'fgtrans' | 'rainbow', reverse: false, opacity: 1 };
export class GradientTool implements Tool {
  id = 'gradient'; label = 'Gradient'; icon = ICONS.gradient; key = 'G'; group = 'fill';
  a: { x: number; y: number } | null = null; b: { x: number; y: number } | null = null;
  buf: Canvas | null = null;
  cursor = () => 'crosshair';
  down(p: PointerInfo) {
    const d = app.doc!, l = d.active, target = paintTarget(d);
    const why = cannotPaint(d, l, target); if (why) { app.toast(why, 'error'); return; }
    this.a = { x: p.x, y: p.y }; this.b = { ...this.a };
    this.buf = createCanvas(d.w, d.h);
    view.live = { layerId: l!.id, target, canvas: this.buf, alpha: gradOpts.opacity, op: 'source-over' };
  }
  move(p: PointerInfo) {
    if (!this.a || !this.buf) return;
    let { x, y } = p;
    if (p.shift) { const ang = Math.round(Math.atan2(y - this.a.y, x - this.a.x) / (Math.PI / 4)) * (Math.PI / 4), r = Math.hypot(x - this.a.x, y - this.a.y); x = this.a.x + Math.cos(ang) * r; y = this.a.y + Math.sin(ang) * r; }
    this.b = { x, y };
    this.paint();
    view.invalidate();
  }
  private stops(): [number, string][] {
    const d = app.doc!, mask = paintTarget(d) === 'mask';
    const fg = mask ? (hexToRgb(app.fg).r > 127 ? '#000000' : 'transparent') : app.fg;
    const bg = mask ? (hexToRgb(app.bg).r > 127 ? '#000000' : 'transparent') : app.bg;
    let s: [number, string][] = gradOpts.mode === 'rainbow'
      ? ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000'].map((c, i, a) => [i / (a.length - 1), c])
      : [[0, fg], [1, gradOpts.mode === 'fgtrans' ? 'transparent' : bg]];
    const fix = (c: string) => c === 'transparent' ? 'rgba(0,0,0,0)' : c;
    s = s.map(([t, c]) => [t, fix(c)]);
    if (gradOpts.reverse) s = s.map(([t, c]) => [1 - t, c] as [number, string]).reverse();
    return s;
  }
  private paint() {
    const d = app.doc!, x = ctx2d(this.buf!), a = this.a!, b = this.b!;
    x.clearRect(0, 0, d.w, d.h);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let g: CanvasGradient;
    const st = this.stops();
    if (gradOpts.type === 'radial') { g = x.createRadialGradient(a.x, a.y, 0, a.x, a.y, len); st.forEach(([t, c]) => g.addColorStop(t, c)); }
    else if (gradOpts.type === 'angle' && (x as any).createConicGradient) { g = (x as any).createConicGradient(Math.atan2(b.y - a.y, b.x - a.x), a.x, a.y); st.forEach(([t, c]) => g.addColorStop(t, c)); }
    else if (gradOpts.type === 'reflected') {
      g = x.createLinearGradient(2 * a.x - b.x, 2 * a.y - b.y, b.x, b.y);
      st.forEach(([t, c]) => { g.addColorStop(0.5 + t / 2, c); g.addColorStop(0.5 - t / 2, c); });
    } else { g = x.createLinearGradient(a.x, a.y, b.x, b.y); st.forEach(([t, c]) => g.addColorStop(t, c)); }
    x.fillStyle = g; x.fillRect(0, 0, d.w, d.h);
  }
  up() {
    if (!this.buf || !this.a) return;
    const d = app.doc!;
    if (this.b && Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y) > 1) {
      const live = view.live!;
      // On masks, transparent stops mean "hide": draw the gradient over a "hide" base so it replaces mask values
      if (live.target === 'mask') {
        const full = createCanvas(d.w, d.h); ctx2d(full).drawImage(this.buf, 0, 0);
        live.op = 'copy' as any;
        const l = d.find(live.layerId)!;
        clipToSelection(d, full);
        pixelEdit(d, l, 'mask', { x: 0, y: 0, w: d.w, h: d.h }, 'Gradient', x => {
          if (d.selection) { x.globalCompositeOperation = 'destination-out'; x.drawImage(d.selection, 0, 0); x.globalCompositeOperation = 'source-over'; x.drawImage(full, 0, 0); }
          else { x.clearRect(0, 0, d.w, d.h); x.drawImage(full, 0, 0); }
        });
      } else commitStroke(d, live, { x: 0, y: 0, w: d.w, h: d.h }, 'Gradient');
    }
    view.live = null; this.buf = null; this.a = this.b = null;
    view.invalidate();
  }
  overlay(c: CanvasRenderingContext2D) {
    if (!this.a || !this.b) return;
    const a = view.toScreen(this.a.x, this.a.y), b = view.toScreen(this.b.x, this.b.y);
    c.strokeStyle = '#000'; c.lineWidth = 3; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke();
  }
  options() {
    return el('div', { class: 'opts' },
      segmented(gradOpts, 'type', [['Linear', 'linear'], ['Radial', 'radial'], ['Reflected', 'reflected'], ['Angle', 'angle']]),
      select('Colors', gradOpts, 'mode', [['Foreground → Background', 'fgbg'], ['Foreground → Transparent', 'fgtrans'], ['Spectrum', 'rainbow']]),
      checkbox('Reverse', gradOpts, 'reverse'), slider('Opacity', gradOpts, 'opacity', 0.01, 1, 0.01));
  }
}

// ---------------- Hand / Zoom ----------------
export class HandTool implements Tool {
  id = 'hand'; label = 'Hand'; icon = ICONS.hand; key = 'H'; group = 'nav';
  options() { return el('div', { class: 'opts' }, button('Fit on screen', () => view.fit()), button('100%', () => view.actualPixels()), el('span', { class: 'hint' }, 'Hold Space with any tool to pan')); }
}
export class ZoomTool implements Tool {
  id = 'zoom'; label = 'Zoom'; icon = ICONS.zoom; key = 'Z'; group = 'nav';
  cursor = () => 'zoom-in';
  down(p: PointerInfo) { view.zoomStep(p.alt ? -1 : 1, p.sx, p.sy); }
  options() { return el('div', { class: 'opts' }, button('Fit on screen', () => view.fit()), button('100%', () => view.actualPixels()), el('span', { class: 'hint' }, 'Click to zoom in, Alt-click to zoom out, Ctrl+wheel anywhere')); }
}
