// Halftone's own project format: keeps every editable property (text, shapes, adjustment layers, styles).
import { Doc, type Layer, newLayer, refreshVector } from '../core/doc';
import { type Canvas, createCanvas, ctx2d, canvasToBlob } from '../core/util';

interface SLayer { [k: string]: any; canvas?: Blob | string; mask?: Blob | string | null; children?: SLayer[]; }
export interface SDoc { format: 'halftone'; version: 1; name: string; w: number; h: number; guidesH: number[]; guidesV: number[]; layers: SLayer[]; activeIndex: number; }

async function blobToDataURL(b: Blob): Promise<string> {
  return new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result as string); r.readAsDataURL(b); });
}
async function loadCanvas(src: Blob | string): Promise<Canvas> {
  const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' } as any);
  const c = createCanvas(bmp.width, bmp.height); ctx2d(c).drawImage(bmp, 0, 0); bmp.close?.();
  return c;
}

/** Serializes a doc. With `asBlobs`, images are Blobs (for IndexedDB); otherwise data URLs (for a JSON file). */
export async function serialize(doc: Doc, asBlobs: boolean): Promise<SDoc> {
  const all = doc.all();
  const img = async (c: Canvas) => { const b = await canvasToBlob(c, 'image/png'); return asBlobs ? b : blobToDataURL(b); };
  const ser = async (l: Layer): Promise<SLayer> => {
    const { canvas, mask, children, id, version, ...rest } = l;
    return {
      ...structuredClone(rest),
      canvas: l.kind === 'raster' || (l.kind === 'text' && canvas.width > 1) ? await img(canvas) : undefined,
      mask: mask ? await img(mask) : null,
      children: await Promise.all(children.map(ser)),
    };
  };
  return { format: 'halftone', version: 1, name: doc.name, w: doc.w, h: doc.h, guidesH: doc.guidesH, guidesV: doc.guidesV,
    layers: await Promise.all(doc.layers.map(ser)), activeIndex: all.findIndex(l => l.id === doc.activeId) };
}

export async function deserialize(s: SDoc): Promise<Doc> {
  if (s.format !== 'halftone') throw new Error('Not a Halftone project');
  const doc = new Doc(s.w, s.h, s.name);
  doc.guidesH = s.guidesH || []; doc.guidesV = s.guidesV || [];
  const de = async (sl: SLayer): Promise<Layer> => {
    const l = newLayer(sl.kind, 1, 1, sl.name);
    const { canvas, mask, children, ...rest } = sl;
    Object.assign(l, rest);
    l.canvas = canvas ? await loadCanvas(canvas) : createCanvas(1, 1);
    l.mask = mask ? await loadCanvas(mask) : null;
    l.children = children ? await Promise.all(children.map(de)) : [];
    if (l.kind === 'shape' || (l.kind === 'text' && !canvas)) refreshVector(l, s.w, s.h);
    return l;
  };
  doc.layers = await Promise.all(s.layers.map(de));
  const all = doc.all();
  doc.activeId = (all[s.activeIndex] || all[all.length - 1])?.id || 0;
  return doc;
}

export async function saveProjectFile(doc: Doc): Promise<Blob> {
  return new Blob([JSON.stringify(await serialize(doc, false))], { type: 'application/json' });
}
