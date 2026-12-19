import { app } from '../core/app';
import { combine, pathMask, magicWand, type SelMode, feather } from '../core/selection';
import { ctx2d, el, normRect, type Rect, createCanvas } from '../core/util';
import { view } from '../render/view';
import { compositeNew, renderLayerAlone } from '../render/composite';
import { checkbox, numberInput, segmented, select, slider } from '../ui/controls';
import { ICONS } from '../ui/icons';
import type { PointerInfo, Tool } from './tool';
import { subjectMask, aiModel, setAiModel } from '../ai/segment';

export const selOpts = { mode: 'new' as SelMode, feather: 0, antialias: true, tolerance: 32, contiguous: true, sampleAll: false, fixed: 'none' as 'none' | 'ratio' };

function modeFrom(p: PointerInfo): SelMode {
  if (p.shift && p.alt) return 'intersect';
  if (p.shift) return 'add';
  if (p.alt) return 'subtract';
  return selOpts.mode;
}

export function applySelection(mask: HTMLCanvasElement, mode: SelMode, label: string) {
  const d = app.doc!;
  let m = mask;
  if (selOpts.feather > 0) m = feather(m, selOpts.feather);
  d.setSelection(combine(d.w, d.h, d.selection, m, mode), label);
}

function modeUI() {
  return segmented(selOpts, 'mode', [
    ['<b>▢</b>', 'new', 'New selection'], ['<b>+</b>', 'add', 'Add (Shift)'], ['<b>−</b>', 'subtract', 'Subtract (Alt)'], ['<b>∩</b>', 'intersect', 'Intersect (Shift+Alt)'],
  ]);
}
function featherUI() { return numberInput('Feather', selOpts, 'feather', 0, 250, 1); }

class MarqueeTool implements Tool {
  group = 'marquee';
  start: { x: number; y: number } | null = null;
  cur: { x: number; y: number } | null = null;
  mode: SelMode = 'new';
  modsAtDown = { shift: false, alt: false };
  constructor(public id: string, public label: string, public icon: string, public key: string, private ellipse: boolean) {}
  cursor = () => 'crosshair';
  rect(): Rect | null {
    if (!this.start || !this.cur) return null;
    let { x, y } = this.cur;
    if ((this as any)._sq) { const s = Math.max(Math.abs(x - this.start.x), Math.abs(y - this.start.y)); x = this.start.x + Math.sign(x - this.start.x || 1) * s; y = this.start.y + Math.sign(y - this.start.y || 1) * s; }
    if ((this as any)._center) { const dx = x - this.start.x, dy = y - this.start.y; return normRect(this.start.x - dx, this.start.y - dy, x, y); }
    return normRect(this.start.x, this.start.y, x, y);
  }
  down(p: PointerInfo) {
    const s = view.snapPoint(p.x, p.y);
    this.start = { x: Math.round(s.x), y: Math.round(s.y) }; this.cur = { ...this.start };
    this.mode = modeFrom(p);
    this.modsAtDown = { shift: p.shift, alt: p.alt };
    (this as any)._sq = (this as any)._center = false;
  }
  move(p: PointerInfo) {
    const s = view.snapPoint(p.x, p.y);
    this.cur = { x: Math.round(s.x), y: Math.round(s.y) };
    // Shift/Alt held at mousedown choose add/subtract/intersect; pressed later they constrain the shape
    (this as any)._sq = p.shift && !this.modsAtDown.shift;
    (this as any)._center = p.alt && !this.modsAtDown.alt;
    view.request();
  }
  up() {
    const r = this.rect(); const d = app.doc!;
    this.start = null;
    if (!r || r.w < 1 || r.h < 1) { if (this.mode === 'new' && d.selection) d.setSelection(null, 'Deselect'); return; }
    const p = new Path2D();
    if (this.ellipse) p.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2); else p.rect(r.x, r.y, r.w, r.h);
    applySelection(pathMask(d.w, d.h, p, selOpts.antialias), this.mode, this.ellipse ? 'Elliptical Marquee' : 'Rectangular Marquee');
  }
  overlay(c: CanvasRenderingContext2D) {
    const r = this.rect(); if (!r) return;
    const a = view.toScreen(r.x, r.y), z = view.zoom;
    c.setLineDash([4, 4]); c.strokeStyle = '#fff'; c.lineWidth = 1;
    c.beginPath();
    if (this.ellipse) c.ellipse(a.x + r.w * z / 2, a.y + r.h * z / 2, r.w * z / 2, r.h * z / 2, 0, 0, Math.PI * 2); else c.rect(a.x + .5, a.y + .5, r.w * z, r.h * z);
    c.stroke(); c.strokeStyle = '#000'; c.lineDashOffset = 4; c.stroke();
    c.setLineDash([]);
    c.fillStyle = 'rgba(0,0,0,.7)'; c.fillRect(a.x + r.w * z + 8, a.y + r.h * z + 8, 74, 18);
    c.fillStyle = '#fff'; c.font = '11px system-ui'; c.fillText(`${Math.round(r.w)} × ${Math.round(r.h)}`, a.x + r.w * z + 13, a.y + r.h * z + 21);
  }
  options() { return el('div', { class: 'opts' }, modeUI(), featherUI(), checkbox('Anti-alias', selOpts, 'antialias'), el('span', { class: 'hint' }, 'Shift = square / add, Alt = from center / subtract')); }
}
export const marqueeRect = () => new MarqueeTool('marqueeRect', 'Rectangular Marquee', ICONS.marqueeRect, 'M', false);
export const marqueeEllipse = () => new MarqueeTool('marqueeEllipse', 'Elliptical Marquee', ICONS.marqueeEllipse, 'M', true);

/** Drag a box around an object; on-device AI finds the object inside it. */
export class ObjectSelectTool extends MarqueeTool {
  constructor() { super('objectSelect', 'Object Selection', ICONS.objectSelect, 'W', false); this.group = 'wand'; }
  up() {
    const r = this.rect(), d = app.doc!, mode = this.mode;
    this.start = null; view.request();
    if (!r || r.w < 8 || r.h < 8) { if (mode === 'new' && d.selection) d.setSelection(null, 'Deselect'); return; }
    const src = selOpts.sampleAll ? compositeNew(d) : sampleCanvas(d);
    return subjectMask(src, r).then(m => {
      if (!app.docs.includes(d)) return;
      if (!m) { app.toast('No object found in that area', 'error'); return; }
      let mm = m;
      if (selOpts.feather > 0) mm = feather(mm, selOpts.feather);
      d.setSelection(combine(d.w, d.h, d.selection, mm, mode), 'Object Selection');
    }).catch(err => { console.warn(err); app.toast('Object selection failed: ' + err.message, 'error'); });
  }
  options() { return el('div', { class: 'opts' }, modeUI(), featherUI(), checkbox('Sample all layers', selOpts, 'sampleAll'), aiQualityUI(), el('span', { class: 'hint' }, 'Drag a box around an object. Runs on your device.')); }
}
export const objectSelect = () => new ObjectSelectTool();

function aiQualityUI() {
  const o = { m: aiModel() };
  const s = select('AI quality', o, 'm', [['Fast', 'fast'], ['High detail (178 MB)', 'quality']], v => setAiModel(v));
  s.title = 'High detail downloads a larger model once, then takes a few seconds per image';
  return s;
}

function sampleCanvas(d: NonNullable<typeof app.doc>) {
  const l = d.active;
  return !l || l.kind === 'group' || l.kind === 'adjustment' ? compositeNew(d) : renderLayerAlone(d, l);
}

export class LassoTool implements Tool {
  id = 'lasso'; label = 'Lasso'; icon = ICONS.lasso; key = 'L'; group = 'lasso';
  pts: { x: number; y: number }[] = []; mode: SelMode = 'new';
  cursor = () => 'crosshair';
  down(p: PointerInfo) { this.pts = [{ x: p.x, y: p.y }]; this.mode = modeFrom(p); }
  move(p: PointerInfo) { this.pts.push({ x: p.x, y: p.y }); view.request(); }
  up() {
    const d = app.doc!;
    if (this.pts.length < 3) { if (this.mode === 'new' && d.selection) d.setSelection(null, 'Deselect'); this.pts = []; return; }
    const p = new Path2D(); this.pts.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y))); p.closePath();
    applySelection(pathMask(d.w, d.h, p, selOpts.antialias), this.mode, 'Lasso');
    this.pts = [];
  }
  overlay(c: CanvasRenderingContext2D) {
    if (this.pts.length < 2) return;
    c.beginPath(); this.pts.forEach((q, i) => { const s = view.toScreen(q.x, q.y); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
    c.strokeStyle = '#000'; c.lineWidth = 2; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 1; c.stroke();
  }
  options() { return el('div', { class: 'opts' }, modeUI(), featherUI(), checkbox('Anti-alias', selOpts, 'antialias')); }
}

export class PolyLassoTool implements Tool {
  id = 'polyLasso'; label = 'Polygonal Lasso'; icon = ICONS.polyLasso; key = 'L'; group = 'lasso';
  pts: { x: number; y: number }[] = []; hoverPt: { x: number; y: number } | null = null; mode: SelMode = 'new';
  cursor = () => 'crosshair';
  down(p: PointerInfo) {
    if (!this.pts.length) this.mode = modeFrom(p);
    if (this.pts.length > 2) {
      const f = view.toScreen(this.pts[0].x, this.pts[0].y);
      if (Math.hypot(f.x - p.sx, f.y - p.sy) < 8) { this.finish(); return; }
    }
    this.pts.push({ x: p.x, y: p.y });
  }
  hover(p: PointerInfo) { this.hoverPt = { x: p.x, y: p.y }; }
  dblclick() { this.finish(); }
  finish() {
    const d = app.doc!;
    if (this.pts.length >= 3) {
      const p = new Path2D(); this.pts.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y))); p.closePath();
      applySelection(pathMask(d.w, d.h, p, selOpts.antialias), this.mode, 'Polygonal Lasso');
    }
    this.pts = []; view.request();
  }
  keydown(e: KeyboardEvent) {
    if (!this.pts.length) return false;
    if (e.key === 'Enter') { this.finish(); return true; }
    if (e.key === 'Escape') { this.pts = []; view.request(); return true; }
    if (e.key === 'Backspace') { this.pts.pop(); view.request(); return true; }
    return false;
  }
  deactivate() { this.pts = []; }
  overlay(c: CanvasRenderingContext2D) {
    if (!this.pts.length) return;
    c.beginPath(); this.pts.forEach((q, i) => { const s = view.toScreen(q.x, q.y); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
    if (this.hoverPt) { const s = view.toScreen(this.hoverPt.x, this.hoverPt.y); c.lineTo(s.x, s.y); }
    c.strokeStyle = '#000'; c.lineWidth = 2; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 1; c.stroke();
  }
  options() { return el('div', { class: 'opts' }, modeUI(), featherUI(), checkbox('Anti-alias', selOpts, 'antialias'), el('span', { class: 'hint' }, 'Click points; double-click or Enter to close')); }
}

export function sampleImage(all: boolean): ImageData {
  const d = app.doc!;
  const l = d.active;
  const c = all || !l || l.kind === 'group' || l.kind === 'adjustment' ? compositeNew(d) : renderLayerAlone(d, l);
  return ctx2d(c).getImageData(0, 0, d.w, d.h);
}

export class WandTool implements Tool {
  id = 'wand'; label = 'Magic Wand'; icon = ICONS.wand; key = 'W'; group = 'wand';
  cursor = () => 'crosshair';
  down(p: PointerInfo) {
    const img = sampleImage(selOpts.sampleAll);
    const m = magicWand(img, p.x, p.y, selOpts.tolerance, selOpts.contiguous, selOpts.antialias);
    applySelection(m, modeFrom(p), 'Magic Wand');
  }
  options() {
    return el('div', { class: 'opts' }, modeUI(), slider('Tolerance', selOpts, 'tolerance', 0, 255, 1), checkbox('Contiguous', selOpts, 'contiguous'),
      checkbox('Sample all layers', selOpts, 'sampleAll'), checkbox('Anti-alias', selOpts, 'antialias'));
  }
}

void createCanvas; void select;
