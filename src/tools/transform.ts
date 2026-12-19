import { app } from '../core/app';
import { type Layer, bump } from '../core/doc';
import { rasterize } from '../core/docops';
import { type Canvas, alphaBounds, createCanvas, ctx2d, el, type Rect } from '../core/util';
import { renderLayerAlone } from '../render/composite';
import { view } from '../render/view';
import { button, segmented } from '../ui/controls';
import { ICONS } from '../ui/icons';
import type { PointerInfo, Tool } from './tool';

type P = { x: number; y: number };

/** Draws src-rect triangle (s0,s1,s2) of img onto ctx at (d0,d1,d2). */
export function drawTriangle(c: CanvasRenderingContext2D, img: Canvas, s0: P, s1: P, s2: P, d0: P, d1: P, d2: P) {
  const denom = s0.x * (s2.y - s1.y) - s1.x * s2.y + s2.x * s1.y + (s1.x - s2.x) * s0.y;
  if (Math.abs(denom) < 1e-9) return;
  const a = -(s0.y * (d2.x - d1.x) - s1.y * d2.x + s2.y * d1.x + (s1.y - s2.y) * d0.x) / denom;
  const b = -(s0.y * (d2.y - d1.y) - s1.y * d2.y + s2.y * d1.y + (s1.y - s2.y) * d0.y) / denom;
  const cc = (s0.x * (d2.x - d1.x) - s1.x * d2.x + s2.x * d1.x + (s1.x - s2.x) * d0.x) / denom;
  const d = (s0.x * (d2.y - d1.y) - s1.x * d2.y + s2.x * d1.y + (s1.x - s2.x) * d0.y) / denom;
  const e = (s0.x * (s2.y * d1.x - s1.y * d2.x) + s0.y * (s1.x * d2.x - s2.x * d1.x) + (s2.x * s1.y - s1.x * s2.y) * d0.x) / denom;
  const f = (s0.x * (s2.y * d1.y - s1.y * d2.y) + s0.y * (s1.x * d2.y - s2.x * d1.y) + (s2.x * s1.y - s1.x * s2.y) * d0.y) / denom;
  // expand the clip triangle slightly to hide seams
  const cx = (d0.x + d1.x + d2.x) / 3, cy = (d0.y + d1.y + d2.y) / 3;
  const ex = (p: P) => { const dx = p.x - cx, dy = p.y - cy, L = Math.hypot(dx, dy) || 1; return { x: p.x + (dx / L) * 0.7, y: p.y + (dy / L) * 0.7 }; };
  const e0 = ex(d0), e1 = ex(d1), e2 = ex(d2);
  c.save();
  c.beginPath(); c.moveTo(e0.x, e0.y); c.lineTo(e1.x, e1.y); c.lineTo(e2.x, e2.y); c.closePath(); c.clip();
  c.transform(a, b, cc, d, e, f);
  const sx = Math.max(0, Math.floor(Math.min(s0.x, s1.x, s2.x)) - 1), sy = Math.max(0, Math.floor(Math.min(s0.y, s1.y, s2.y)) - 1);
  const sw = Math.min(img.width, Math.ceil(Math.max(s0.x, s1.x, s2.x)) + 2) - sx, sh = Math.min(img.height, Math.ceil(Math.max(s0.y, s1.y, s2.y)) + 2) - sy;
  if (sw > 0 && sh > 0) c.drawImage(img, sx, sy, sw, sh, sx, sy, sw, sh);
  c.restore();
}

/** Draws img warped through a mapping (u,v)∈[0,1]² → doc point using an n×n mesh. */
export function drawMesh(c: CanvasRenderingContext2D, img: Canvas, map: (u: number, v: number) => P, n: number) {
  const W = img.width, H = img.height;
  const grid: P[][] = [];
  for (let j = 0; j <= n; j++) { grid.push([]); for (let i = 0; i <= n; i++) grid[j].push(map(i / n, j / n)); }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const s00 = { x: (i / n) * W, y: (j / n) * H }, s10 = { x: ((i + 1) / n) * W, y: (j / n) * H };
    const s01 = { x: (i / n) * W, y: ((j + 1) / n) * H }, s11 = { x: ((i + 1) / n) * W, y: ((j + 1) / n) * H };
    drawTriangle(c, img, s00, s10, s11, grid[j][i], grid[j][i + 1], grid[j + 1][i + 1]);
    drawTriangle(c, img, s00, s11, s01, grid[j][i], grid[j + 1][i + 1], grid[j + 1][i]);
  }
}

export function homography(q: P[]) {
  const [p0, p1, p2, p3] = q;
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  let a, b, c, d, e, f, g = 0, h = 0;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    a = p1.x - p0.x; b = p3.x - p0.x; c = p0.x; d = p1.y - p0.y; e = p3.y - p0.y; f = p0.y;
  } else {
    const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
    const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
    g = (sx * dy2 - dx2 * sy) / den; h = (dx1 * sy - sx * dy1) / den;
    a = p1.x - p0.x + g * p1.x; b = p3.x - p0.x + h * p3.x; c = p0.x;
    d = p1.y - p0.y + g * p1.y; e = p3.y - p0.y + h * p3.y; f = p0.y;
  }
  return (u: number, v: number): P => { const w = g * u + h * v + 1; return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w }; };
}

const bern = (t: number) => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
export function bezierPatch(cp: P[]) {
  return (u: number, v: number): P => {
    const bu = bern(u), bv = bern(v); let x = 0, y = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const w = bu[i] * bv[j]; x += cp[j * 4 + i].x * w; y += cp[j * 4 + i].y * w; }
    return { x, y };
  };
}

type Mode = 'free' | 'perspective' | 'warp';
interface Free { cx: number; cy: number; w: number; h: number; angle: number; }

export class TransformTool implements Tool {
  id = 'transform'; label = 'Free Transform'; icon = ICONS.move; group = 'hidden';
  state: {
    layer: Layer; src: Canvas; hole: Canvas; bounds: Rect; hadSel: boolean; prevTool: string;
    mode: Mode; free: Free; quad: P[]; warp: P[];
  } | null = null;
  drag: { kind: string; i?: number; start: P; free: Free; quad: P[]; warp: P[]; a0?: number } | null = null;
  opts = { mode: 'free' as Mode };
  onEnd: (() => void) | null = null;

  begin(prevTool: string): boolean {
    const d = app.doc!; const l = d.active;
    if (!l || l.kind === 'group' || l.kind === 'adjustment') { app.toast('Select a pixel, text or shape layer to transform', 'error'); return false; }
    if (l.locked) { app.toast('Layer is locked', 'error'); return false; }
    const content = renderLayerAlone(d, { ...l, mask: null, styles: null, opacity: 1, blend: 'source-over', visible: true } as Layer);
    const piece = createCanvas(d.w, d.h), px = ctx2d(piece); px.drawImage(content, 0, 0);
    const hole = createCanvas(d.w, d.h), hx = ctx2d(hole);
    if (d.selection) {
      px.globalCompositeOperation = 'destination-in'; px.drawImage(d.selection, 0, 0);
      hx.drawImage(content, 0, 0); hx.globalCompositeOperation = 'destination-out'; hx.drawImage(d.selection, 0, 0);
    }
    const b = alphaBounds(piece);
    if (!b) { app.toast('Nothing to transform here', 'error'); return false; }
    const src = createCanvas(b.w, b.h); ctx2d(src).drawImage(piece, -b.x, -b.y);
    const free = { cx: b.x + b.w / 2, cy: b.y + b.h / 2, w: b.w, h: b.h, angle: 0 };
    this.opts.mode = 'free';
    this.state = { layer: l, src, hole, bounds: b, hadSel: !!d.selection, prevTool, mode: 'free', free, quad: this.freeQuad(free), warp: [] };
    this.preview();
    return true;
  }
  freeQuad(f: Free): P[] {
    const c = Math.cos(f.angle), s = Math.sin(f.angle);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const x = (u * f.w) / 2, y = (v * f.h) / 2; return { x: f.cx + x * c - y * s, y: f.cy + x * s + y * c }; });
  }
  private setMode(m: Mode) {
    const s = this.state!; if (s.mode === m) return;
    if (s.mode === 'free') s.quad = this.freeQuad(s.free);
    if (m === 'warp') {
      const map = s.mode === 'warp' ? bezierPatch(s.warp) : homography(s.quad);
      s.warp = []; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s.warp.push(map(i / 3, j / 3));
    }
    if (m === 'free' && s.mode !== 'free') {
      // back to a box around the current shape
      const pts = s.mode === 'warp' ? s.warp : s.quad;
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
      // keep current pixels by baking: simpler to reset to bbox of quad
      s.free = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, angle: 0 };
    }
    s.mode = m; this.opts.mode = m;
    this.preview();
  }
  private mapping(): { map: (u: number, v: number) => P; n: number } | { affine: DOMMatrix } {
    const s = this.state!;
    if (s.mode === 'free') {
      const f = s.free;
      return { affine: new DOMMatrix().translate(f.cx, f.cy).rotate((f.angle * 180) / Math.PI).scale(f.w / s.src.width, f.h / s.src.height).translate(-s.src.width / 2, -s.src.height / 2) };
    }
    if (s.mode === 'perspective') return { map: homography(s.quad), n: 24 };
    return { map: bezierPatch(s.warp), n: 24 };
  }
  private render(): Canvas {
    const d = app.doc!, s = this.state!;
    const out = createCanvas(d.w, d.h), x = ctx2d(out);
    x.drawImage(s.hole, 0, 0);
    x.imageSmoothingQuality = 'high';
    const m = this.mapping();
    if ('affine' in m) { x.setTransform(m.affine); x.drawImage(s.src, 0, 0); x.setTransform(1, 0, 0, 1, 0, 0); }
    else drawMesh(x, s.src, m.map, m.n);
    return out;
  }
  preview() {
    const s = this.state!; const c = this.render();
    view.live = { layerId: s.layer.id, target: 'pixels', canvas: c, alpha: 1, op: 'source-over', replace: c, replaceX: 0, replaceY: 0 };
    view.invalidate(); app.events.emit('options');
  }
  commit() {
    const s = this.state; if (!s) return;
    const d = app.doc!; const out = this.render();
    d.transact('Free Transform', () => {
      rasterize(s.layer);
      s.layer.canvas = out; s.layer.x = 0; s.layer.y = 0; bump(s.layer);
      if (s.hadSel) {
        const sel = createCanvas(d.w, d.h), sx = ctx2d(sel); sx.drawImage(out, 0, 0); sx.globalCompositeOperation = 'destination-out'; sx.drawImage(s.hole, 0, 0);
        sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#000'; sx.fillRect(0, 0, d.w, d.h);
        d.selection = sel;
      }
    });
    this.end();
  }
  cancel() { this.end(); }
  private end() {
    view.live = null; this.state = null; view.invalidate();
    this.onEnd?.();
  }

  // ---- interaction ----
  private handles(): { kind: string; i: number; p: P }[] {
    const s = this.state!;
    if (s.mode === 'warp') return s.warp.map((p, i) => ({ kind: 'warp', i, p }));
    const q = s.mode === 'free' ? this.freeQuad(s.free) : s.quad;
    const hs = q.map((p, i) => ({ kind: 'corner', i, p }));
    if (s.mode === 'free') for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; hs.push({ kind: 'edge', i, p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }); }
    return hs;
  }
  private inside(p: P): boolean {
    const s = this.state!;
    const q = s.mode === 'free' ? this.freeQuad(s.free) : s.mode === 'perspective' ? s.quad : [s.warp[0], s.warp[3], s.warp[15], s.warp[12]];
    let ins = false;
    for (let i = 0, j = 3; i < 4; j = i++) { if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) ins = !ins; }
    return ins;
  }
  private hit(p: PointerInfo) {
    for (const h of this.handles()) { const s = view.toScreen(h.p.x, h.p.y); if (Math.hypot(s.x - p.sx, s.y - p.sy) < 8) return h; }
    if (this.inside(p)) return { kind: 'move', i: -1 };
    return { kind: this.state!.mode === 'free' ? 'rotate' : 'none', i: -1 };
  }
  cursor = () => 'default';
  hover(p: PointerInfo) {
    if (!this.state) return;
    const h = this.hit(p);
    view.canvas.style.cursor = h.kind === 'move' ? 'move' : h.kind === 'rotate' ? 'alias' : h.kind === 'none' ? 'default' : 'crosshair';
  }
  down(p: PointerInfo) {
    const s = this.state; if (!s) return;
    const h = this.hit(p);
    this.drag = { kind: h.kind, i: h.i, start: { x: p.x, y: p.y }, free: { ...s.free }, quad: s.quad.map(q => ({ ...q })), warp: s.warp.map(q => ({ ...q })), a0: Math.atan2(p.y - s.free.cy, p.x - s.free.cx) };
  }
  move(p: PointerInfo) {
    const s = this.state, dr = this.drag; if (!s || !dr) return;
    const dx = p.x - dr.start.x, dy = p.y - dr.start.y;
    if (dr.kind === 'move') {
      if (s.mode === 'free') { s.free.cx = dr.free.cx + dx; s.free.cy = dr.free.cy + dy; }
      else if (s.mode === 'perspective') s.quad = dr.quad.map(q => ({ x: q.x + dx, y: q.y + dy }));
      else s.warp = dr.warp.map(q => ({ x: q.x + dx, y: q.y + dy }));
    } else if (dr.kind === 'rotate') {
      let a = dr.free.angle + Math.atan2(p.y - dr.free.cy, p.x - dr.free.cx) - dr.a0!;
      if (p.shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      s.free.angle = a;
    } else if (dr.kind === 'warp') {
      s.warp = dr.warp.map(q => ({ ...q })); s.warp[dr.i!] = { x: dr.warp[dr.i!].x + dx, y: dr.warp[dr.i!].y + dy };
    } else if (dr.kind === 'corner' && s.mode === 'perspective') {
      s.quad = dr.quad.map(q => ({ ...q })); s.quad[dr.i!] = { x: dr.quad[dr.i!].x + dx, y: dr.quad[dr.i!].y + dy };
    } else if (dr.kind === 'corner' || dr.kind === 'edge') {
      // free scale in the box's local frame; opposite side stays fixed
      const f = dr.free, c = Math.cos(f.angle), sn = Math.sin(f.angle);
      const loc = (x: number, y: number) => ({ x: (x - f.cx) * c + (y - f.cy) * sn, y: -(x - f.cx) * sn + (y - f.cy) * c });
      const lp = loc(p.x, p.y);
      let x0 = -f.w / 2, x1 = f.w / 2, y0 = -f.h / 2, y1 = f.h / 2;
      const i = dr.i!;
      const signs = dr.kind === 'corner' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]][i] : [[0, -1], [1, 0], [0, 1], [-1, 0]][i];
      if (signs[0] < 0) x0 = lp.x; if (signs[0] > 0) x1 = lp.x;
      if (signs[1] < 0) y0 = lp.y; if (signs[1] > 0) y1 = lp.y;
      let w = x1 - x0, h = y1 - y0;
      if (p.shift && dr.kind === 'corner') {
        const k = Math.max(Math.abs(w) / f.w, Math.abs(h) / f.h);
        w = Math.sign(w || 1) * f.w * k; h = Math.sign(h || 1) * f.h * k;
        if (signs[0] < 0) x0 = x1 - w; else x1 = x0 + w;
        if (signs[1] < 0) y0 = y1 - h; else y1 = y0 + h;
      }
      if (p.alt) { // scale around center
        const hw = signs[0] ? Math.abs(lp.x) : f.w / 2, hh = signs[1] ? Math.abs(lp.y) : f.h / 2;
        x0 = -hw; x1 = hw; y0 = -hh; y1 = hh;
      }
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      s.free = { cx: f.cx + mx * c - my * sn, cy: f.cy + mx * sn + my * c, w: x1 - x0 || 1, h: y1 - y0 || 1, angle: f.angle };
    }
    this.preview();
  }
  up() { this.drag = null; }
  keydown(e: KeyboardEvent) {
    if (!this.state) return false;
    if (e.key === 'Enter') { this.commit(); return true; }
    if (e.key === 'Escape') { this.cancel(); return true; }
    return false;
  }
  overlay(c: CanvasRenderingContext2D) {
    const s = this.state; if (!s) return;
    c.strokeStyle = '#4ea1ff'; c.lineWidth = 1;
    if (s.mode === 'warp') {
      const map = bezierPatch(s.warp);
      c.beginPath();
      for (let k = 0; k <= 3; k++) for (const dir of [0, 1]) {
        for (let t = 0; t <= 20; t++) { const q = dir ? map(k / 3, t / 20) : map(t / 20, k / 3); const sp = view.toScreen(q.x, q.y); t ? c.lineTo(sp.x, sp.y) : c.moveTo(sp.x, sp.y); }
      }
      c.stroke();
    } else {
      const q = s.mode === 'free' ? this.freeQuad(s.free) : s.quad;
      c.beginPath(); q.forEach((p, i) => { const sp = view.toScreen(p.x, p.y); i ? c.lineTo(sp.x, sp.y) : c.moveTo(sp.x, sp.y); }); c.closePath(); c.stroke();
    }
    for (const h of this.handles()) { const sp = view.toScreen(h.p.x, h.p.y); c.fillStyle = '#fff'; c.fillRect(sp.x - 4, sp.y - 4, 8, 8); c.strokeRect(sp.x - 4, sp.y - 4, 8, 8); }
  }
  options() {
    const s = this.state;
    const info = s && s.mode === 'free' ? `W ${Math.round((s.free.w / s.bounds.w) * 100)}%  H ${Math.round((s.free.h / s.bounds.h) * 100)}%  ∠ ${Math.round((s.free.angle * 180) / Math.PI)}°` : '';
    return el('div', { class: 'opts' },
      el('b', {}, 'Transform'),
      segmented(this.opts, 'mode', [['Free', 'free', 'Scale, rotate, move'], ['Perspective', 'perspective', 'Drag corners independently'], ['Warp', 'warp', 'Bend with a 4×4 grid']], (m: Mode) => this.setMode(m)),
      el('span', { class: 'hint' }, info),
      button('Apply', () => this.commit(), 'primary'), button('Cancel', () => this.cancel()),
      el('span', { class: 'hint' }, 'Shift keeps proportions / snaps angle, Alt scales from center. Enter applies, Esc cancels.'));
  }
}
