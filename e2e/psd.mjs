// Browser round trip for PSD text layers and layer effects, run against `vite preview`.
// Builds a doc in the real app, saves it as PSD, checks the bytes with ag-psd in Node,
// reopens the PSD in the app and compares the editable data and the rendered pixels.
import { chromium } from 'playwright-core';
import { readPsd } from 'ag-psd';
import assert from 'node:assert/strict';

const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
await p.goto(process.env.URL || 'http://localhost:4173/');
await p.waitForFunction(() => !!window.__halftone);

const STYLES = {
  dropShadow: { enabled: true, color: '#102030', opacity: 0.6, angle: 135, distance: 9, size: 14 },
  stroke: { enabled: true, color: '#ff0000', opacity: 0.9, size: 4, position: 'outside' },
  outerGlow: { enabled: false, color: '#ffee00', opacity: 0.5, size: 12 },
  innerGlow: { enabled: true, color: '#00ff88', opacity: 0.4, size: 7 },
  bevel: { enabled: true, size: 6, depth: 150, angle: 60, highlight: '#ffffff', shadow: '#202020', opacity: 0.7 },
  colorOverlay: { enabled: true, color: '#3366cc', opacity: 0.25 },
};
const TEXTS = [
  { text: 'Halftone\nround trip', font: 'Arial', size: 48, color: '#c03020', bold: true, italic: false, align: 'left', x: 40, y: 30, lineHeight: 1.2, letterSpacing: 0 },
  { text: 'Centred', font: 'Georgia', size: 36, color: '#204080', bold: false, italic: true, align: 'center', x: 300, y: 220, lineHeight: 1.5, letterSpacing: 3.6 },
  { text: 'HHH', font: 'Arial', size: 60, color: '#000000', bold: false, italic: false, align: 'right', x: 560, y: 300, lineHeight: 1.2, letterSpacing: 0 },
];

const res = await p.evaluate(async ({ STYLES, TEXTS }) => {
  const H = window.__halftone;
  const c = document.createElement('canvas'); c.width = 600; c.height = 400;
  const x = c.getContext('2d'); x.fillStyle = '#eeeeee'; x.fillRect(0, 0, 600, 400);
  H.IO.newFromCanvas(c, 'psd-rt');
  const doc = H.app.doc;
  const layers = TEXTS.map((t, i) => {
    const l = H.newLayer('text', doc.w, doc.h, 'Text ' + i);
    l.text = { ...t };
    H.refreshVector(l, doc.w, doc.h);
    doc.layers.push(l);
    return l;
  });
  layers[0].styles = structuredClone(STYLES);
  const shape = H.newLayer('raster', doc.w, doc.h, 'Box');
  const sx = shape.canvas.getContext('2d'); sx.fillStyle = '#44aa44'; sx.fillRect(380, 40, 160, 120);
  shape.styles = { dropShadow: STYLES.dropShadow, stroke: { ...STYLES.stroke, position: 'center' } };
  doc.layers.push(shape);

  // Where does the browser actually draw the baseline of "HHH"? Bottom of the ink of a capital H.
  const ink = layers[2].canvas.getContext('2d').getImageData(0, 0, doc.w, doc.h).data;
  let bottom = -1;
  for (let y = doc.h - 1; y >= 0 && bottom < 0; y--) for (let xx = 0; xx < doc.w; xx++) if (ink[(y * doc.w + xx) * 4 + 3] > 128) { bottom = y + 1; break; }

  const before = H.compositeNew(doc).getContext('2d').getImageData(0, 0, doc.w, doc.h).data;
  const w = H.PSD.writePSDFile(doc);
  const bytes = Array.from(new Uint8Array(w.data));
  const r = H.PSD.readPSDFile(w.data, 'rt.psd');
  const d2 = r.doc;
  const after = H.compositeNew(d2).getContext('2d').getImageData(0, 0, d2.w, d2.h).data;
  let diff = 0;
  for (let i = 0; i < before.length; i++) diff += Math.abs(before[i] - after[i]);

  // Edit a reopened text layer: it must re-render from the PSD data in the same place.
  const t0 = d2.layers.find(l => l.name === 'Text 0');
  const pxBefore = H.compositeNew(d2).getContext('2d').getImageData(0, 0, d2.w, d2.h).data;
  H.refreshVector(t0, d2.w, d2.h);
  const pxAfter = H.compositeNew(d2).getContext('2d').getImageData(0, 0, d2.w, d2.h).data;
  let editDiff = 0;
  for (let i = 0; i < pxBefore.length; i++) editDiff += Math.abs(pxBefore[i] - pxAfter[i]);

  return {
    bytes, writeWarnings: w.warnings, readWarnings: r.warnings, bottom,
    meanDiff: diff / before.length, editDiff: editDiff / pxBefore.length,
    layers: d2.layers.map(l => ({ name: l.name, kind: l.kind, text: l.text, styles: l.styles })),
  };
}, { STYLES, TEXTS });

const ok = (name, fn) => { try { fn(); console.log('ok  ', name); } catch (e) { errs.push(name + ': ' + e.message); console.log('FAIL', name, e.message); } };

ok('no warnings on write or read', () => { assert.deepEqual(res.writeWarnings, []); assert.deepEqual(res.readWarnings, []); });
ok('text layers reopen as editable text', () => {
  for (let i = 0; i < TEXTS.length; i++) {
    const l = res.layers.find(l => l.name === 'Text ' + i);
    assert.equal(l.kind, 'text');
    assert.deepEqual(l.text, TEXTS[i]);
  }
});
ok('layer effects reopen as editable styles', () => {
  assert.deepEqual(res.layers.find(l => l.name === 'Text 0').styles, STYLES);
  assert.deepEqual(res.layers.find(l => l.name === 'Box').styles, { dropShadow: STYLES.dropShadow, stroke: { ...STYLES.stroke, position: 'center' } });
});
ok('rendered pixels match after the round trip', () => assert.ok(res.meanDiff < 0.5, 'mean channel diff ' + res.meanDiff));
ok('editing reopened text redraws it in place', () => assert.ok(res.editDiff < 0.5, 'mean channel diff ' + res.editDiff));

// Independent check of the file itself, as Photoshop would see it.
const psd = readPsd(new Uint8Array(res.bytes).buffer, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
const L = n => psd.children.find(l => l.name === n);
ok('PSD holds real text data', () => {
  assert.equal(L('Text 0').text.text.replace(/\r/g, '\n'), 'Halftone\nround trip');
  assert.equal(L('Text 0').text.style.font.name, 'Arial-BoldMT');
  assert.equal(L('Text 1').text.style.font.name, 'Georgia-Italic');
  assert.equal(L('Text 1').text.paragraphStyle.justification, 'center');
  assert.equal(L('Text 1').text.style.tracking, 100);
  assert.equal(L('Text 2').text.paragraphStyle.justification, 'right');
});
ok('PSD text origin sits on the drawn baseline', () => {
  const ty = L('Text 2').text.transform[5];
  assert.ok(Math.abs(ty - res.bottom) <= 1.5, `baseline ${ty} vs ink bottom ${res.bottom}`);
});
ok('PSD holds real layer effects', () => {
  const fx = L('Text 0').effects;
  assert.equal(fx.dropShadow[0].distance.value, 9);
  assert.equal(fx.stroke[0].size.value, 4);
  assert.equal(fx.outerGlow.enabled, false);
  assert.equal(fx.bevel.strength, 150);
  assert.equal(fx.solidFill[0].opacity, 0.25);
});

console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'ERRORS:');
await b.close();
process.exit(errs.length ? 1 : 0);
