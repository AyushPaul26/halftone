import UTIF from 'utif';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { type Canvas, createCanvas, ctx2d, canvasToBlob } from '../core/util';

function onWhite(c: Canvas): Canvas {
  const o = createCanvas(c.width, c.height), x = ctx2d(o);
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(c, 0, 0);
  return o;
}

export function encodeBMP(c: Canvas): Blob {
  const w = c.width, h = c.height, d = ctx2d(onWhite(c)).getImageData(0, 0, w, h).data;
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h;
  const b = new DataView(new ArrayBuffer(size));
  b.setUint8(0, 0x42); b.setUint8(1, 0x4d); b.setUint32(2, size, true); b.setUint32(10, 54, true);
  b.setUint32(14, 40, true); b.setInt32(18, w, true); b.setInt32(22, h, true); b.setUint16(26, 1, true); b.setUint16(28, 24, true);
  b.setUint32(34, row * h, true); b.setInt32(38, 2835, true); b.setInt32(42, 2835, true);
  for (let y = 0; y < h; y++) {
    let o = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; b.setUint8(o++, d[i + 2]); b.setUint8(o++, d[i + 1]); b.setUint8(o++, d[i]); }
  }
  return new Blob([b.buffer], { type: 'image/bmp' });
}

export function encodeGIF(c: Canvas): Blob {
  const w = c.width, h = c.height, d = ctx2d(c).getImageData(0, 0, w, h).data;
  const hasAlpha = d.some((v, i) => i % 4 === 3 && v < 128);
  const palette = quantize(d, 256, { format: hasAlpha ? 'rgba4444' : 'rgb565', oneBitAlpha: true });
  const index = applyPalette(d, palette, hasAlpha ? 'rgba4444' : 'rgb565');
  const enc = GIFEncoder();
  const ti = hasAlpha ? palette.findIndex((p: number[]) => p[3] === 0) : -1;
  enc.writeFrame(index, w, h, { palette, transparent: ti >= 0, transparentIndex: Math.max(0, ti) });
  enc.finish();
  return new Blob([enc.bytes()], { type: 'image/gif' });
}

export function encodeTIFF(c: Canvas): Blob {
  const d = ctx2d(c).getImageData(0, 0, c.width, c.height).data;
  const buf = UTIF.encodeImage(new Uint8Array(d.buffer.slice(0)), c.width, c.height);
  return new Blob([buf], { type: 'image/tiff' });
}

export function decodeTIFF(buf: ArrayBuffer): Canvas {
  const ifds = UTIF.decode(buf);
  const page = ifds.find((i: any) => i.width && i.height) || ifds[0];
  UTIF.decodeImage(buf, page, ifds);
  const rgba = UTIF.toRGBA8(page);
  const c = createCanvas(page.width, page.height);
  ctx2d(c).putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, page.width * page.height * 4), page.width, page.height), 0, 0);
  return c;
}

/** Minimal single-page PDF with the image embedded as JPEG. */
export async function encodePDF(c: Canvas, quality = 0.92): Promise<Blob> {
  const jpg = new Uint8Array(await (await canvasToBlob(onWhite(c), 'image/jpeg', quality)).arrayBuffer());
  const w = c.width * 0.75, h = c.height * 0.75; // 96 dpi → points
  const enc = new TextEncoder();
  const parts: Uint8Array[] = []; const offsets: number[] = []; let len = 0;
  const push = (s: string | Uint8Array) => { const b = typeof s === 'string' ? enc.encode(s) : s; parts.push(b); len += b.length; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const obj = (n: number, body: string | (() => void)) => { offsets[n] = len; push(`${n} 0 obj\n`); if (typeof body === 'string') push(body); else body(); push('\nendobj\n'); };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w.toFixed(2)} ${h.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, () => { push(`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); push(jpg); push('\nendstream'); });
  const content = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 0 0 cm /Im0 Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}
