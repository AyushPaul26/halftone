// Tests halftone-editor/ops in plain Node, against the built package (npm run build:lib first).
// Checks that the DOM-free entry really runs without a browser and gives known results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjust, adjustInPlace, filter, pipeline, adjustDefaults, filterDefaults, ADJUSTMENTS, FILTERS, curveLut } from '../packages/halftone-editor/dist/ops.js';

const px = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) d.set(f(i % w, Math.floor(i / w)), i * 4); return { data: d, width: w, height: h }; };
const gradient = () => px(16, 8, (x, y) => [x * 16, y * 32, 128, 255]);

test('every adjustment and filter runs in Node with its defaults and keeps the size', () => {
  for (const a of ADJUSTMENTS) { const o = adjust(gradient(), a.type); assert.equal(o.data.length, 16 * 8 * 4, a.type); }
  for (const f of FILTERS) { const o = filter(gradient(), f.type); assert.equal(o.width, 16, f.type); assert.equal(o.data.length, 16 * 8 * 4, f.type); }
});

test('adjust() does not change its input; adjustInPlace() does', () => {
  const img = gradient(), before = Array.from(img.data);
  const out = adjust(img, 'invert');
  assert.deepEqual(Array.from(img.data), before);
  assert.equal(out.data[0], 255 - before[0]);
  adjustInPlace(img, 'invert');
  assert.equal(img.data[0], 255 - before[0]);
});

test('known results: invert, threshold, posterize, identity defaults', () => {
  const one = (r, g, b) => px(1, 1, () => [r, g, b, 255]);
  assert.deepEqual(Array.from(adjust(one(10, 20, 30), 'invert').data), [245, 235, 225, 255]);
  assert.deepEqual(Array.from(adjust(one(200, 200, 200), 'threshold', { level: 128 }).data), [255, 255, 255, 255]);
  assert.deepEqual(Array.from(adjust(one(20, 20, 20), 'threshold', { level: 128 }).data), [0, 0, 0, 255]);
  assert.deepEqual(Array.from(adjust(one(100, 100, 100), 'posterize', { levels: 2 }).data), [0, 0, 0, 255]);
  // Defaults change nothing for these
  for (const t of ['brightnessContrast', 'levels', 'curves', 'exposure', 'hueSaturation', 'colorBalance', 'vibrance']) {
    const img = gradient();
    assert.deepEqual(Array.from(adjust(img, t).data), Array.from(img.data), t);
  }
});

test('blur of a flat image is the same flat image; blur spreads a dot', () => {
  const flat = px(9, 9, () => [50, 100, 150, 255]);
  assert.deepEqual(Array.from(filter(flat, 'gaussianBlur', { radius: 3 }).data), Array.from(flat.data));
  const dot = px(9, 9, (x, y) => (x === 4 && y === 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  const b = filter(dot, 'gaussianBlur', { radius: 2 });
  assert.ok(b.data[(4 * 9 + 4) * 4] < 255 && b.data[(4 * 9 + 5) * 4] > 0);
});

test('pipeline runs steps in order and equals running them one by one', () => {
  const img = gradient();
  const a = pipeline(img, [['hueSaturation', { hue: 40 }], ['gaussianBlur', { radius: 1.5 }], ['posterize', { levels: 5 }]]);
  const b = adjust(filter(adjust(img, 'hueSaturation', { hue: 40 }), 'gaussianBlur', { radius: 1.5 }), 'posterize', { levels: 5 });
  assert.deepEqual(Array.from(a.data), Array.from(b.data));
  assert.throws(() => pipeline(img, [['nope', {}]]), /Unknown/);
});

test('defaults, curve LUT and input checks', () => {
  assert.equal(adjustDefaults('levels').gamma, 1);
  assert.equal(filterDefaults('gaussianBlur').radius, 4);
  const lut = curveLut([[0, 0], [255, 255]]);
  assert.equal(lut.length, 256); assert.equal(lut[77], 77);
  assert.throws(() => adjust({ data: new Uint8ClampedArray(3), width: 1, height: 1 }, 'invert'), TypeError);
});
