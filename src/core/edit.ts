import { app } from './app';
import { type Doc, type Layer, bump, ensureLayerCovers, hasStyles } from './doc';
import { CompoundCommand, PixelCommand, type Command } from './history';
import { type Canvas, type Rect, createCanvas, ctx2d, rectIntersect, rectInt } from './util';
import type { LiveStroke } from '../render/composite';

class CanvasSwapCommand implements Command {
  label = 'Expand layer';
  constructor(private l: Layer, private b: [Canvas, number, number], private a: [Canvas, number, number]) {}
  undo() { [this.l.canvas, this.l.x, this.l.y] = this.b; bump(this.l); }
  redo() { [this.l.canvas, this.l.x, this.l.y] = this.a; bump(this.l); }
}

/** Returns a reason string if the layer can't take pixel edits. */
export function cannotPaint(doc: Doc, l: Layer | null, target: 'pixels' | 'mask' = doc.editMask ? 'mask' : 'pixels'): string | null {
  if (!l) return 'No layer selected';
  if (target === 'mask') return l.mask ? null : 'This layer has no mask';
  if (l.locked) return 'Layer is locked';
  if (l.kind === 'group') return 'Select a pixel layer (groups have no pixels)';
  if (l.kind === 'adjustment') return 'Adjustment layers have no pixels. Paint on its mask instead.';
  if (l.kind === 'text' || l.kind === 'shape') return 'Rasterize this layer first (Layer › Rasterize)';
  if (!app.doc?.isVisible(l)) return 'Layer is hidden';
  return null;
}

export function paintTarget(doc: Doc): 'pixels' | 'mask' {
  const l = doc.active;
  return doc.editMask && l?.mask ? 'mask' : 'pixels';
}

/**
 * Record an in-place pixel edit of layer pixels (or mask) within a doc-space rect.
 * fn receives the target context already translated to doc space.
 */
export function pixelEdit(doc: Doc, l: Layer, target: 'pixels' | 'mask', docRect: Rect, label: string, fn: (ctx: CanvasRenderingContext2D) => void) {
  const cmds: Command[] = [];
  let area = rectIntersect(rectInt(docRect), { x: 0, y: 0, w: doc.w, h: doc.h });
  if (!area) return;
  if (target === 'pixels' && l.kind === 'raster') {
    const b: [Canvas, number, number] = [l.canvas, l.x, l.y];
    if (ensureLayerCovers(l, area)) cmds.push(new CanvasSwapCommand(l, b, [l.canvas, l.x, l.y]));
  }
  const c = target === 'mask' ? l.mask! : l.canvas;
  const ox = target === 'mask' ? 0 : l.x, oy = target === 'mask' ? 0 : l.y;
  const local = rectIntersect({ x: area.x - ox, y: area.y - oy, w: area.w, h: area.h }, { x: 0, y: 0, w: c.width, h: c.height });
  if (!local) return;
  const x = ctx2d(c);
  const before = x.getImageData(local.x, local.y, local.w, local.h);
  x.save(); x.translate(-ox, -oy);
  fn(x);
  x.restore();
  const after = x.getImageData(local.x, local.y, local.w, local.h);
  cmds.push(new PixelCommand(label, l, target, local, before, after));
  bump(l);
  doc.history.push(cmds.length === 1 ? cmds[0] : new CompoundCommand(label, cmds));
  // only `area` changed, unless layer styles (shadows, glows) spread the edit further
  doc.events.emit('change', target === 'mask' || !hasStyles(l) ? area : undefined);
  doc.events.emit('layers');
}

/** Clips a doc-space canvas to the current selection (in place). */
export function clipToSelection(doc: Doc, c: Canvas) {
  if (!doc.selection) return;
  const x = ctx2d(c);
  x.save(); x.globalCompositeOperation = 'destination-in'; x.globalAlpha = 1; x.drawImage(doc.selection, 0, 0); x.restore();
}

/** Merges a live stroke buffer into its layer and records undo. */
export function commitStroke(doc: Doc, live: LiveStroke, dirty: Rect | null, label: string) {
  const l = doc.find(live.layerId);
  if (!l || !dirty) return;
  clipToSelection(doc, live.canvas);
  const locked = live.target === 'pixels' && l.lockAlpha;
  let src = live.canvas, op = live.op;
  if (locked && op === 'destination-out') {
    // transparency is locked: erasing paints the background colour instead of removing pixels
    const c = createCanvas(live.canvas.width, live.canvas.height), cx = ctx2d(c);
    cx.drawImage(live.canvas, 0, 0); cx.globalCompositeOperation = 'source-in'; cx.fillStyle = app.bg; cx.fillRect(0, 0, c.width, c.height);
    src = c; op = 'source-over';
  }
  pixelEdit(doc, l, live.target, dirty, label, x => {
    x.globalAlpha = live.alpha;
    x.globalCompositeOperation = locked && op === 'source-over' ? 'source-atop' : op;
    x.drawImage(src, 0, 0);
  });
}

/**
 * Applies a whole-ImageData transform to the active layer's pixels (or mask), restricted to the
 * selection (soft-blended by its alpha). Used by adjustments and filters.
 */
export async function applyPixelOp(doc: Doc, l: Layer, target: 'pixels' | 'mask', label: string, op: (img: ImageData) => Promise<ImageData> | ImageData) {
  const c = target === 'mask' ? l.mask! : l.canvas;
  const ox = target === 'mask' ? 0 : l.x, oy = target === 'mask' ? 0 : l.y;
  let area: Rect = { x: 0, y: 0, w: c.width, h: c.height };
  let selData: Uint8ClampedArray | null = null;
  if (doc.selection) {
    const sb = { x: 0, y: 0, w: doc.w, h: doc.h };
    const a = rectIntersect({ x: sb.x - ox, y: sb.y - oy, w: sb.w, h: sb.h }, area);
    if (!a) return;
    area = a;
    const sel = createCanvas(area.w, area.h);
    ctx2d(sel).drawImage(doc.selection, -(area.x + ox), -(area.y + oy));
    selData = ctx2d(sel).getImageData(0, 0, area.w, area.h).data;
  }
  const x = ctx2d(c);
  const before = x.getImageData(area.x, area.y, area.w, area.h);
  const result = await op(before);
  if (selData) {
    const r = result.data, b = before.data;
    for (let i = 0; i < r.length; i += 4) {
      const k = selData[i + 3] / 255;
      if (k >= 1) continue;
      r[i] = b[i] + (r[i] - b[i]) * k; r[i + 1] = b[i + 1] + (r[i + 1] - b[i + 1]) * k;
      r[i + 2] = b[i + 2] + (r[i + 2] - b[i + 2]) * k; r[i + 3] = b[i + 3] + (r[i + 3] - b[i + 3]) * k;
    }
  }
  x.putImageData(result, area.x, area.y);
  bump(l);
  doc.history.push(new PixelCommand(label, l, target, area, before, result));
  doc.events.emit('change'); doc.events.emit('layers');
}

/** Region of the active target within its canvas, plus a getter for preview purposes. */
export function targetCanvas(doc: Doc, l: Layer, target: 'pixels' | 'mask') {
  return target === 'mask' ? { c: l.mask!, ox: 0, oy: 0 } : { c: l.canvas, ox: l.x, oy: l.y };
}
