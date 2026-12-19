// Round-trip tests for PSD text layers and layer effects.
// Runs in plain Node (no browser): the mapping lives in src/io/psdmap.ts, and ag-psd
// writes/reads real PSD bytes here, so these check the actual file structure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPsd, writePsd, type Psd } from 'ag-psd';
import { effectsToStyles, stylesToEffects, textFromPsd, textToPsd, parsePsFont, psFontName, colorToHex } from '../src/io/psdmap.ts';
import type { LayerStyles, TextData } from '../src/core/doc.ts';

const ASCENT = 0.9;
const ascentOf = () => ASCENT;

/** Writes a PSD with one layer per entry through ag-psd and reads it back. */
function roundTrip(layers: Psd['children'], extra: Partial<Psd> = {}): Psd {
  const buf = writePsd({ width: 400, height: 300, children: layers, ...extra } as Psd);
  return readPsd(buf, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
}

const ALL_STYLES: LayerStyles = {
  dropShadow: { enabled: true, color: '#102030', opacity: 0.6, angle: 135, distance: 9, size: 14 },
  stroke: { enabled: true, color: '#ff0000', opacity: 0.9, size: 4, position: 'inside' },
  outerGlow: { enabled: false, color: '#ffee00', opacity: 0.5, size: 12 },
  innerGlow: { enabled: true, color: '#00ff88', opacity: 0.4, size: 7 },
  bevel: { enabled: true, size: 6, depth: 150, angle: 60, highlight: '#ffffff', shadow: '#202020', opacity: 0.7 },
  colorOverlay: { enabled: true, color: '#3366cc', opacity: 0.25 },
};

test('layer effects survive a PSD write → read round trip', () => {
  const warnings: string[] = [];
  const psd = roundTrip([{ name: 'fx', effects: stylesToEffects(ALL_STYLES) }]);
  const fx = psd.children![0].effects;
  assert.ok(fx, 'effects written');
  assert.equal(fx!.dropShadow?.length, 1);
  assert.equal(fx!.bevel?.style, 'inner bevel');
  const back = effectsToStyles(fx, 120, m => warnings.push(m));
  assert.deepEqual(back, ALL_STYLES);
  assert.deepEqual(warnings, []);
});

test('each effect round-trips on its own', () => {
  for (const key of Object.keys(ALL_STYLES) as (keyof LayerStyles)[]) {
    const st = { [key]: ALL_STYLES[key] } as LayerStyles;
    const psd = roundTrip([{ name: key, effects: stylesToEffects(st) }]);
    assert.deepEqual(effectsToStyles(psd.children![0].effects, 120, () => {}), st, key);
  }
});

test('no styles → no effects block', () => {
  assert.equal(stylesToEffects(null), undefined);
  assert.equal(stylesToEffects({}), undefined);
  assert.equal(effectsToStyles(undefined, 120, () => {}), null);
});

test('Photoshop-style effects: global light, scale, float colours, master switch, unsupported kinds', () => {
  const warnings: string[] = [];
  const st = effectsToStyles({
    scale: 2,
    dropShadow: [
      { enabled: true, useGlobalLight: true, angle: 10, color: { fr: 1, fg: 0, fb: 0 }, opacity: 0.5, distance: { units: 'Pixels', value: 3 }, size: { units: 'Points', value: 4 } },
      { enabled: true },
    ],
    innerShadow: [{ enabled: true }],
    satin: { enabled: true },
    bevel: { enabled: true, style: 'emboss' },
  }, 90, m => warnings.push(m))!;
  assert.deepEqual(st.dropShadow, { enabled: true, color: '#ff0000', opacity: 0.5, angle: 90, distance: 6, size: 8 });
  assert.equal(st.bevel?.depth, 100);
  assert.ok(warnings.some(w => /first drop shadow/.test(w)));
  assert.ok(warnings.some(w => /Inner shadow/.test(w)));
  assert.ok(warnings.some(w => /Satin/.test(w)));
  assert.ok(warnings.some(w => /emboss/.test(w)));

  const off = effectsToStyles({ disabled: true, stroke: [{ enabled: true, size: { units: 'Pixels', value: 2 } }] }, 120, () => {})!;
  assert.equal(off.stroke?.enabled, false, 'master "effects off" switch disables each effect');
});

const TEXT: TextData = {
  text: 'Hello\nHalftone', font: 'Open Sans', size: 40, color: '#c03020', bold: true, italic: false,
  align: 'center', x: 200, y: 50, lineHeight: 1.5, letterSpacing: 2,
};

test('text layers survive a PSD write → read round trip', () => {
  const psd = roundTrip([{ name: 'title', text: textToPsd(TEXT, ASCENT) }]);
  const t = psd.children![0].text!;
  assert.equal(t.text.replace(/\r/g, '\n'), TEXT.text);
  assert.equal(t.style?.font?.name, 'OpenSans-Bold');
  const warnings: string[] = [];
  const back = textFromPsd(t, m => warnings.push(m), ascentOf);
  assert.deepEqual(back, TEXT);
  assert.deepEqual(warnings, []);
});

test('text round-trips for every alignment, auto leading and italic', () => {
  for (const align of ['left', 'center', 'right'] as const) for (const [bold, italic] of [[false, false], [false, true], [true, true]]) {
    const t: TextData = { ...TEXT, align, bold, italic, lineHeight: 1.2, letterSpacing: 0, font: 'Arial' };
    const psd = roundTrip([{ name: 't', text: textToPsd(t, ASCENT) }]);
    assert.deepEqual(textFromPsd(psd.children![0].text!, () => {}, ascentOf), t, `${align} ${bold} ${italic}`);
  }
});

test('text and effects together on one layer', () => {
  const psd = roundTrip([{ name: 'both', text: textToPsd(TEXT, ASCENT), effects: stylesToEffects(ALL_STYLES) }]);
  const l = psd.children![0];
  assert.deepEqual(textFromPsd(l.text!, () => {}, ascentOf), TEXT);
  assert.deepEqual(effectsToStyles(l.effects, 120, () => {}), ALL_STYLES);
});

test('Photoshop-style text: scaled transform, box text, tracking, mixed runs', () => {
  const warnings: string[] = [];
  const t = textFromPsd({
    text: 'Big\rtext',
    transform: [2, 0, 0, 2, 100, 80],
    shapeType: 'box', boxBounds: [0, -10, 150, 60],
    style: { font: { name: 'TimesNewRomanPS-ItalicMT' }, fontSize: 12, tracking: 100, fillColor: { r: 0, g: 128, b: 255 }, autoLeading: false, leading: 18 },
    styleRuns: [{ length: 3, style: {} }, { length: 5, style: { fontSize: 20 } }],
    paragraphStyle: { justification: 'right' },
  }, m => warnings.push(m), ascentOf)!;
  assert.equal(t.font, 'Times New Roman');
  assert.equal(t.italic, true);
  assert.equal(t.bold, false);
  assert.equal(t.size, 24);
  assert.equal(t.lineHeight, 1.5);
  assert.equal(t.letterSpacing, 2.4);
  assert.equal(t.color, '#0080ff');
  assert.equal(t.align, 'right');
  assert.equal(t.x, 400);
  assert.equal(t.y, 60);
  assert.equal(t.text, 'Big\ntext');
  assert.ok(warnings.some(w => /Paragraph text/.test(w)));
  assert.ok(warnings.some(w => /mixed/.test(w)));
});

test('vertical text and text on a path stay as pixels', () => {
  assert.equal(textFromPsd({ text: 'x', orientation: 'vertical' }, () => {}, ascentOf), null);
  assert.equal(textFromPsd({ text: 'x', textPath: { data: {} } as any }, () => {}, ascentOf), null);
});

test('PostScript font names', () => {
  assert.deepEqual(parsePsFont('ArialMT'), { family: 'Arial', bold: false, italic: false });
  assert.deepEqual(parsePsFont('Arial-BoldItalicMT'), { family: 'Arial', bold: true, italic: true });
  assert.deepEqual(parsePsFont('OpenSans-SemiboldItalic'), { family: 'Open Sans', bold: true, italic: true });
  assert.deepEqual(parsePsFont('Roboto-Regular'), { family: 'Roboto', bold: false, italic: false });
  for (const fam of ['Arial', 'Times New Roman', 'Courier New', 'Open Sans', 'Georgia'])
    for (const b of [false, true]) for (const i of [false, true]) assert.deepEqual(parsePsFont(psFontName(fam, b, i)), { family: fam, bold: b, italic: i });
});

test('colour conversion', () => {
  assert.equal(colorToHex({ r: 255, g: 128, b: 0 }), '#ff8000');
  assert.equal(colorToHex({ fr: 0, fg: 0.5, fb: 1 }), '#0080ff');
  assert.equal(colorToHex({ k: 100 }), '#000000');
  assert.equal(colorToHex({ h: 120, s: 100, b: 100 }), '#00ff00');
  assert.equal(colorToHex(undefined, '#abcdef'), '#abcdef');
});
