import { ADJUSTMENTS, type AdjustType, type ParamDef, type Pt, curveLut } from '../ops/adjust';
import { createCanvas, ctx2d, el, clamp } from '../core/util';
import { slider, select } from './controls';

/** Histogram (luminance) of an image for display. */
export function histogram(img: ImageData | null): Uint32Array {
  const h = new Uint32Array(256);
  if (!img) return h;
  const d = img.data, step = Math.max(4, Math.floor(d.length / 4 / 400000) * 4);
  for (let i = 0; i < d.length; i += step) if (d[i + 3]) h[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++;
  return h;
}
function drawHist(x: CanvasRenderingContext2D, h: Uint32Array, W: number, H: number) {
  let max = 0; for (let i = 0; i < 256; i++) max = Math.max(max, h[i]);
  if (!max) return;
  x.fillStyle = 'rgba(160,170,185,.35)';
  for (let i = 0; i < 256; i++) { const v = Math.sqrt(h[i] / max) * H; x.fillRect((i / 256) * W, H - v, W / 256 + 0.5, v); }
}

export function curvesWidget(params: any, hist: Uint32Array, onInput: () => void, onCommit: () => void): HTMLElement {
  const S = 256;
  const cv = createCanvas(S, S); cv.className = 'curves';
  let active = -1;
  const pts = (): Pt[] => params[params.channel];
  const color: Record<string, string> = { rgb: '#e6e8eb', r: '#ff5a5a', g: '#4cd964', b: '#4ea1ff' };
  const draw = () => {
    const x = ctx2d(cv);
    x.fillStyle = '#16181c'; x.fillRect(0, 0, S, S);
    drawHist(x, hist, S, S);
    x.strokeStyle = 'rgba(255,255,255,.12)'; x.beginPath();
    for (let i = 1; i < 4; i++) { x.moveTo((i * S) / 4, 0); x.lineTo((i * S) / 4, S); x.moveTo(0, (i * S) / 4); x.lineTo(S, (i * S) / 4); }
    x.moveTo(0, S); x.lineTo(S, 0); x.stroke();
    const lut = curveLut(pts());
    x.strokeStyle = color[params.channel]; x.lineWidth = 2; x.beginPath();
    for (let i = 0; i < 256; i++) { const yy = S - (lut[i] / 255) * S; i ? x.lineTo(i, yy) : x.moveTo(i, yy); }
    x.stroke();
    for (const [i, p] of pts().entries()) { x.fillStyle = i === active ? '#fff' : '#111'; x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.beginPath(); x.arc(p[0], S - p[1], 4.5, 0, 7); x.fill(); x.stroke(); }
  };
  const toPt = (e: PointerEvent): Pt => { const r = cv.getBoundingClientRect(); return [clamp(((e.clientX - r.left) / r.width) * 255, 0, 255), clamp(255 - ((e.clientY - r.top) / r.height) * 255, 0, 255)]; };
  cv.addEventListener('pointerdown', e => {
    const p = toPt(e), list = pts().map(q => [...q] as Pt);
    active = list.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 10);
    if (active < 0) { list.push(p); list.sort((a, b) => a[0] - b[0]); active = list.findIndex(q => q === p || (q[0] === p[0] && q[1] === p[1])); }
    params[params.channel] = list;
    try { cv.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const mv = (ev: PointerEvent) => {
      const q = toPt(ev), l = pts().map(z => [...z] as Pt);
      const r = cv.getBoundingClientRect(), outside = ev.clientY > r.bottom + 30 || ev.clientY < r.top - 30;
      if (outside && l.length > 2 && active > 0 && active < l.length - 1) { l.splice(active, 1); active = -1; params[params.channel] = l; draw(); onInput(); return; }
      if (active < 0) return;
      const lo = active > 0 ? l[active - 1][0] + 1 : 0, hi = active < l.length - 1 ? l[active + 1][0] - 1 : 255;
      l[active] = [clamp(q[0], lo, hi), q[1]];
      params[params.channel] = l; draw(); onInput();
    };
    const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); onCommit(); };
    cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up);
    draw(); onInput();
  });
  cv.addEventListener('dblclick', () => { params[params.channel] = [[0, 0], [255, 255]]; draw(); onInput(); onCommit(); });
  draw();
  return el('div', { class: 'curves-wrap' },
    select('Channel', params, 'channel', [['RGB', 'rgb'], ['Red', 'r'], ['Green', 'g'], ['Blue', 'b']], () => { active = -1; draw(); }),
    cv, el('div', { class: 'hint' }, 'Click to add points, drag off the graph to remove, double-click to reset'));
}

function levelsWidget(params: any, hist: Uint32Array, defs: ParamDef[], onInput: () => void, onCommit: () => void) {
  const cv = createCanvas(256, 90); cv.className = 'hist';
  const draw = () => {
    const x = ctx2d(cv); x.fillStyle = '#16181c'; x.fillRect(0, 0, 256, 90); drawHist(x, hist, 256, 90);
    x.fillStyle = '#4ea1ff'; for (const v of [params.inBlack, params.inWhite]) x.fillRect(v - 1, 0, 2, 90);
  };
  draw();
  return el('div', {}, cv, ...defs.map(d => wrapCommit(slider(d.label, params, d.key, d.min, d.max, d.step || 1, () => { draw(); onInput(); }), onCommit)));
}

function wrapCommit(e: HTMLElement, onCommit: () => void) { e.addEventListener('change', onCommit); return e; }

/** Builds the editor for an adjustment's parameters. */
export function adjustEditor(type: AdjustType, params: any, hist: Uint32Array, onInput: () => void, onCommit: () => void): HTMLElement {
  const def = ADJUSTMENTS.find(a => a.type === type)!;
  if (type === 'curves') return curvesWidget(params, hist, onInput, onCommit);
  if (type === 'levels') return levelsWidget(params, hist, def.params, onInput, onCommit);
  if (!def.params.length) return el('div', { class: 'hint' }, 'No settings');
  return el('div', {}, ...def.params.map(d => wrapCommit(slider(d.label, params, d.key, d.min, d.max, d.step || 1, onInput), onCommit)));
}

export function paramsEditor(defs: ParamDef[], params: any, onInput: () => void): HTMLElement {
  return el('div', {}, ...defs.map(d => slider(d.label, params, d.key, d.min, d.max, d.step || 1, onInput)));
}
