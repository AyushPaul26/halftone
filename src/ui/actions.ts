import { app } from '../core/app';
import { Doc, newLayer, duplicateLayer, bump } from '../core/doc';
import { mergeDown, mergeVisible, flatten, rasterize, flipDoc, rotateDoc, flipLayer, rotateLayer, trimToContent, cropDoc } from '../core/docops';
import * as S from '../core/selection';
import { createCanvas, ctx2d, alphaBounds } from '../core/util';
import { view } from '../render/view';
import { promptNumbers, confirmDialog } from './dialog';
import { startTransform } from '../tools/registry';
import { subjectMask } from '../ai/segment';
import { compositeNew, renderLayerAlone } from '../render/composite';

const doc = () => app.doc!;

export function addMask(fromSelection: boolean) {
  const d = doc(), l = d.active; if (!l) return;
  if (l.mask) { d.editMask = true; d.events.emit('layers'); return; }
  d.transact('Add Layer Mask', () => {
    const m = createCanvas(d.w, d.h), x = ctx2d(m);
    if (fromSelection && d.selection) x.drawImage(d.selection, 0, 0); else { x.fillStyle = '#000'; x.fillRect(0, 0, d.w, d.h); }
    l.mask = m; l.maskEnabled = true;
    d.editMask = true;
  });
  if (fromSelection && d.selection) d.setSelection(null, 'Deselect');
}
export function hideAllMask() {
  const d = doc(), l = d.active; if (!l || l.mask) return;
  d.transact('Add Layer Mask', () => { l.mask = createCanvas(d.w, d.h); l.maskEnabled = true; d.editMask = true; });
}
export function deleteMask() { const d = doc(), l = d.active; if (!l?.mask) return; d.transact('Delete Layer Mask', () => { l.mask = null; d.editMask = false; }); }
export function applyMask() {
  const d = doc(), l = d.active; if (!l?.mask || l.kind !== 'raster') { deleteMask(); return; }
  d.transact('Apply Layer Mask', () => {
    const c = createCanvas(l.canvas.width, l.canvas.height), x = ctx2d(c);
    x.drawImage(l.canvas, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(l.mask!, -l.x, -l.y);
    l.canvas = c; l.mask = null; d.editMask = false; bump(l);
  });
}
export function toggleClip() { const d = doc(), l = d.active; if (!l) return; d.transact(l.clip ? 'Release Clipping Mask' : 'Create Clipping Mask', () => { l.clip = !l.clip; }); }
export function rasterizeActive() { const d = doc(), l = d.active; if (!l) return; d.transact('Rasterize Layer', () => rasterize(l)); }
export function mergeDownAction() { mergeDown(doc()); }
export function mergeVisibleAction() { mergeVisible(doc()); }
export function flattenAction() { flatten(doc()); }

export function newLayerAction() { const d = doc(); d.transact('New Layer', () => d.addLayer(d.newRasterLayer())); }
export function newGroupAction() {
  const d = doc(), l = d.active;
  d.transact('New Group', () => {
    const g = newLayer('group', 1, 1, 'Group ' + (d.all().filter(x => x.kind === 'group').length + 1));
    d.addLayer(g, l && l.kind !== 'group' ? l : l);
  });
}
export function groupLayersAction() {
  const d = doc(), l = d.active; if (!l) return;
  d.transact('Group Layer', () => {
    const list = d.parentList(l.id)!, i = list.indexOf(l);
    const g = newLayer('group', 1, 1, 'Group ' + (d.all().filter(x => x.kind === 'group').length + 1));
    list.splice(i, 1, g); g.children = [l]; d.activeId = g.id;
  });
}
export function ungroupAction() {
  const d = doc(), g = d.active; if (!g || g.kind !== 'group') return;
  d.transact('Ungroup', () => { const list = d.parentList(g.id)!, i = list.indexOf(g); list.splice(i, 1, ...g.children); d.activeId = (g.children[g.children.length - 1] || list[Math.min(i, list.length - 1)] || d.parentGroup(list[0]?.id ?? -1) || d.layers[d.layers.length - 1])?.id || 0; });
}
export function duplicateAction() { const d = doc(), l = d.active; if (!l) return; d.transact('Duplicate Layer', () => d.addLayer(duplicateLayer(l), l)); }
export function deleteLayerAction() { const d = doc(), l = d.active; if (!l) return; d.transact('Delete Layer', () => d.removeLayer(l)); }
export function layerViaCopy(cut: boolean) {
  const d = doc(), l = d.active;
  if (!l || l.kind !== 'raster') { app.toast('Select a pixel layer', 'error'); return; }
  d.transact(cut ? 'Layer via Cut' : 'Layer via Copy', () => {
    const piece = createCanvas(d.w, d.h), x = ctx2d(piece);
    x.drawImage(l.canvas, l.x, l.y);
    if (d.selection) { x.globalCompositeOperation = 'destination-in'; x.drawImage(d.selection, 0, 0); }
    if (cut && d.selection) {
      // replace the canvas rather than edit it: the undo snapshot keeps the old one
      const rest = createCanvas(l.canvas.width, l.canvas.height), lx = ctx2d(rest);
      lx.drawImage(l.canvas, 0, 0); lx.globalCompositeOperation = 'destination-out'; lx.drawImage(d.selection, -l.x, -l.y);
      l.canvas = rest; bump(l);
    }
    const n = newLayer('raster', d.w, d.h, l.name + (cut ? ' cut' : ' copy')); n.canvas = piece;
    d.addLayer(n, l);
  });
}
export function arrange(dir: 'front' | 'forward' | 'backward' | 'back') {
  const d = doc(), l = d.active; if (!l) return;
  const list = d.parentList(l.id)!, i = list.indexOf(l);
  const j = dir === 'front' ? list.length - 1 : dir === 'back' ? 0 : dir === 'forward' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1);
  if (i === j) return;
  d.transact('Arrange Layer', () => { list.splice(i, 1); list.splice(j, 0, l); });
}
export function selectLayerAlpha() {
  const d = doc(), l = d.active; if (!l || l.kind === 'group' || l.kind === 'adjustment') return;
  d.setSelection(S.maskFromAlpha(d.w, d.h, l.canvas, l.x, l.y), 'Select Layer Pixels');
}

// ---------------- On-device AI ----------------
/** Select > Subject: selects the main subject of the visible image. */
export async function selectSubject() {
  const d = doc();
  try {
    const m = await subjectMask(compositeNew(d));
    if (!app.docs.includes(d)) return;
    if (!m) { app.toast('No subject found', 'error'); return; }
    d.setSelection(m, 'Select Subject');
  } catch (err: any) { console.warn(err); app.toast('Select subject failed: ' + err.message, 'error'); }
}
/** Layer > Remove background: hides everything but the subject with a layer mask (non-destructive). */
export async function removeBackground() {
  const d = doc(), l = d.active;
  if (!l || l.kind !== 'raster') { app.toast('Select a pixel layer', 'error'); return; }
  try {
    const m = await subjectMask(renderLayerAlone(d, l));
    if (!app.docs.includes(d) || !d.all().includes(l)) return;
    if (!m) { app.toast('No subject found on this layer', 'error'); return; }
    d.transact('Remove Background', () => {
      if (l.mask) { const x = ctx2d(m); x.globalCompositeOperation = 'destination-in'; x.drawImage(l.mask, 0, 0); }
      l.mask = m; l.maskEnabled = true; d.editMask = false;
    });
  } catch (err: any) { console.warn(err); app.toast('Remove background failed: ' + err.message, 'error'); }
}

// ---------------- Select menu ----------------
export function selectAll() { const d = doc(); const m = createCanvas(d.w, d.h), x = ctx2d(m); x.fillRect(0, 0, d.w, d.h); d.setSelection(m, 'Select All'); }
export function deselect() { const d = doc(); if (d.selection) d.setSelection(null, 'Deselect'); }
export function invertSel() { const d = doc(); if (!d.selection) { selectAll(); return; } d.setSelection(S.invert(d.w, d.h, d.selection), 'Inverse'); }
async function selAmount(title: string, fn: (r: number) => HTMLCanvasElement | null, def = 5) {
  const d = doc(); if (!d.selection) { app.toast('Make a selection first', 'error'); return; }
  const v = await promptNumbers(title, [{ key: 'r', label: 'Amount (px)', min: 1, max: 500, value: def }]);
  if (v) d.setSelection(fn(v.r), title);
}
export const featherSel = () => selAmount('Feather', r => S.feather(doc().selection!, r));
export const growSel = () => selAmount('Expand Selection', r => S.grow(doc().selection!, r));
export const shrinkSel = () => selAmount('Contract Selection', r => S.shrink(doc().w, doc().h, doc().selection!, r));
export const borderSel = () => selAmount('Border', r => S.border(doc().w, doc().h, doc().selection!, r), 10);
export function cropToSelection() {
  const d = doc(); if (!d.selection) { app.toast('Make a selection first', 'error'); return; }
  const b = alphaBounds(d.selection, 0); if (!b) return;
  cropDoc(d, b, 'Crop to Selection'); view.fit();
}
export function trimAction() { trimToContent(doc()); view.fit(); }

// ---------------- Image menu ----------------
export const rotateCW = () => { rotateDoc(doc(), 90); view.fit(); };
export const rotateCCW = () => { rotateDoc(doc(), -90); view.fit(); };
export const rotate180 = () => { rotateDoc(doc(), 180); };
export const flipH = () => flipDoc(doc(), true);
export const flipV = () => flipDoc(doc(), false);
export const flipLayerH = () => doc().active && flipLayer(doc(), doc().active!, true);
export const flipLayerV = () => doc().active && flipLayer(doc(), doc().active!, false);
export const rotateLayer90 = (deg: number) => doc().active && rotateLayer(doc(), doc().active!, deg);
export const freeTransform = () => startTransform();

// ---------------- File ----------------
export async function closeDoc(which?: unknown) {
  const d = which instanceof Doc ? which : app.doc; if (!d) return;
  if (d.dirty && !(await confirmDialog('Close image', `“${d.name}” has unsaved changes. Close anyway?`, 'Close'))) return;
  app.closeDoc(d);
}

// ---------------- View ----------------
export function addGuide() {
  promptNumbers('New Guide', [{ key: 'h', label: 'Horizontal at (px, -1 = none)', min: -1, max: 100000, value: -1 }, { key: 'v', label: 'Vertical at (px, -1 = none)', min: -1, max: 100000, value: Math.round(doc().w / 2) }]).then(r => {
    if (!r) return; const d = doc();
    if (r.h >= 0) d.guidesH.push(r.h); if (r.v >= 0) d.guidesV.push(r.v);
    app.showGuides = true; view.request();
  });
}
export function clearGuides() { const d = doc(); d.guidesH = []; d.guidesV = []; view.request(); }
