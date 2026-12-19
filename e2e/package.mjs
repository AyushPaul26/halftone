// End-to-end check of the halftone-editor package as another project would use it:
// packs it with npm, installs the tarball into a fresh Vite app, type-checks a TypeScript file
// that uses it, builds the app and runs the API in headless Chrome.
// Run `npm run build:lib` first (npm run e2e:package does both).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, rmSync, existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = resolve(import.meta.dirname, '..');
const PKG = join(ROOT, 'packages/halftone-editor');
const dir = mkdtempSync(join(tmpdir(), 'halftone-consumer-'));
const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) { console.log(r.stdout, r.stderr); throw new Error(`${cmd} ${args.join(' ')} failed`); }
  return r.stdout;
};

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };

// 1. Pack and install like a user would.
run('npm', ['pack', '--pack-destination', dir], PKG);
const tgz = readdirSync(dir).find(f => f.endsWith('.tgz'));
const files = JSON.parse(run('npm', ['pack', '--dry-run', '--json'], PKG))[0].files.map(f => f.path);
ok('tarball has no source maps or sources', !files.some(f => f.endsWith('.map') || f.startsWith('src/')), files.join(' '));
ok('tarball has both entries and their types', ['dist/index.js', 'dist/ops.js', 'dist/types/lib/index.d.ts', 'dist/types/lib/ops.d.ts'].every(f => files.includes(f)));
ok('tarball has the AI model and the halftone-models command', ['models/u2netp.onnx', 'models/README.md', 'bin/halftone-models.mjs'].every(f => files.includes(f)), files.join(' '));
ok('tarball does not inline the AI runtime WASM', !files.some(f => f.endsWith('.wasm')));

writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module', dependencies: { 'halftone-editor': `file:./${tgz}` } }));
run('npm', ['install', '--no-audit', '--no-fund'], dir);
// Self-host the AI files like the README says (fast model + runtime); reuse the app's ISNet parts as `--quality` would write them.
run('npx', ['halftone-models', 'public/ai'], dir);
ok('halftone-models copies the runtime and fast model', ['u2netp.onnx', 'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'].every(f => existsSync(join(dir, 'public/ai', f))));
const ISNET = join(ROOT, 'public/models/isnet');
const haveIsnet = existsSync(join(ISNET, 'manifest.json'));
if (haveIsnet) cpSync(ISNET, join(dir, 'public/ai/isnet'), { recursive: true });
else console.log('note: public/models/isnet missing (run node scripts/fetch-models.mjs); skipping the high-detail model checks');
// Cross-origin isolated, so the AI runtime may use threads.
writeFileSync(join(dir, 'vite.config.js'), `const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
export default { server: { headers }, preview: { headers } };`);
writeFileSync(join(dir, 'index.html'), '<!doctype html><meta charset="utf-8"><body><script type="module" src="./main.ts"></script></body>');
// main.ts is also the type check: it uses the public API with the package's own .d.ts.
writeFileSync(join(dir, 'main.ts'), `
import * as H from 'halftone-editor';
import * as O from 'halftone-editor/ops';
import { open, create, HalftoneImage, HalftoneError, type LayerInfo } from 'halftone-editor';
const img: HalftoneImage = create(64, 32, { background: '#336699' });
const id: number = img.addText({ text: 'Hi', x: 4, y: 4, size: 12, color: '#fff' });
const layers: LayerInfo[] = img.layers;
async function typed() {
  await img.adjust('hueSaturation', { hue: 30 });
  await img.filter('gaussianBlur', { radius: 2 });
  // @ts-expect-error: not a gaussianBlur parameter
  await img.filter('gaussianBlur', { amount: 2 });
  const b: Blob = await img.toBlob('webp', { quality: 0.8 });
  const again = await open(b);
  H.configureAI({ baseUrl: './ai/', threads: 4 });
  await again.removeBackground(undefined, { model: 'quality', onProgress: (p: H.AIProgress) => p.pct, apply: false });
  const found: boolean = await again.selectSubject({ region: { x: 0, y: 0, w: 10, h: 10 }, mode: 'add' });
  const m: HTMLCanvasElement | null = await H.subjectMask(b, { model: 'fast' });
  // @ts-expect-error: not a model
  await H.subjectMask(b, { model: 'huge' });
  const px: O.Pixels = O.adjust({ data: new Uint8ClampedArray(4), width: 1, height: 1 }, 'invert');
  return [id, layers, again, px, HalftoneError, found, m];
}
(window as any).H = H; (window as any).O = O; void typed;
`);
writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES2022', 'DOM', 'DOM.Iterable'], strict: true, noEmit: true, skipLibCheck: false, types: [] }, include: ['main.ts'] }));
const tsc = spawnSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', dir], { encoding: 'utf8' });
ok('consumer TypeScript compiles against the package types', tsc.status === 0, tsc.stdout + tsc.stderr);

// 2. Build the consumer app with Vite and serve it.
run(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'], dir);
const server = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', '4181', '--strictPort'], { cwd: dir, stdio: 'ignore' });
const URL_ = 'http://localhost:4181/';
for (let i = 0; i < 50 && !(await fetch(URL_).then(r => r.ok, () => false)); i++) await new Promise(r => setTimeout(r, 200));

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  const errs = [];
  let workers = 0; page.on('worker', () => workers++);
  const requests = []; page.on('request', r => requests.push(r.url()));
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errs.push(`${r.status()} ${r.url()}`); });
  await page.goto(URL_);
  await page.waitForFunction(() => window.H && window.O);

  const results = await page.evaluate(async () => {
    const { open, create, HalftoneError } = window.H;
    const out = {};
    const px = (img, x, y) => Array.from(img.toImageData().data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const near = (a, b, t = 2) => a.every((v, i) => Math.abs(v - b[i]) <= t);
    const snap = img => Array.from(img.toImageData().data);

    // create + basics
    const img = create(200, 100, { background: '#ff0000' });
    out.size = [img.width, img.height];
    out.bgPixel = px(img, 5, 5);
    out.layerCount = img.layers.length;

    // destructive adjustment (worker path) and its undo
    const s0 = snap(img);
    await img.adjust('invert');
    out.inverted = px(img, 5, 5);
    img.undo(); out.undoInvert = same(snap(img), s0);
    img.redo(); out.redoInvert = same(px(img, 5, 5), [0, 255, 255, 255]);
    img.undo();

    // filter vs ops on the same pixels: identical (lib runs ops in a worker, O runs inline)
    const g = create(64, 64, { background: 'transparent' });
    g.draw(x => { const gr = x.createLinearGradient(0, 0, 64, 64); gr.addColorStop(0, '#123456'); gr.addColorStop(1, '#fedcba'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); x.fillStyle = '#fff'; x.fillRect(20, 20, 10, 10); });
    const raw = g.toImageData();
    await g.filter('gaussianBlur', { radius: 3 });
    const viaOps = window.O.filter(raw, 'gaussianBlur', { radius: 3 });
    out.filterMatchesOps = same(Array.from(g.toImageData().data), Array.from(viaOps.data));
    await g.adjust('curves', { rgb: [[0, 0], [128, 180], [255, 255]] });
    out.curvesMatchesOps = same(Array.from(g.toImageData().data), Array.from(window.O.adjust(viaOps, 'curves', { rgb: [[0, 0], [128, 180], [255, 255]] }).data));

    // selection limits edits
    img.selectRect({ x: 0, y: 0, w: 50, h: 100 });
    out.hasSel = img.hasSelection;
    img.fill('#0000ff');
    out.fillInside = px(img, 10, 10); out.fillOutside = px(img, 150, 10);
    await img.adjust('invert');
    out.invInside = px(img, 10, 10); out.invOutside = px(img, 150, 10);
    img.deselect();

    // text, shapes, adjustment layers, layer props
    const t = img.addText({ text: 'Hello', x: 60, y: 30, size: 30, color: '#ffffff', bold: true });
    out.textKind = img.layers.find(l => l.id === t).kind;
    out.textBounds = img.layers.find(l => l.id === t).bounds;
    img.setText(t, { text: 'Hello world' });
    out.textEdited = img.layers.find(l => l.id === t).text.text;
    const sh = img.addShape({ kind: 'rect', x: 150, y: 60, w: 40, h: 30, fill: '#00ff00' });
    out.shapePixel = px(img, 170, 75);
    img.setLayer(sh, { opacity: 0.5, blend: 'multiply' });
    out.shapeInfo = (({ opacity, blend }) => ({ opacity, blend }))(img.layers.find(l => l.id === sh));
    img.setLayer(sh, { visible: false });
    out.hiddenPixel = px(img, 170, 75);
    const before = snap(img);
    const adj = img.addAdjustmentLayer('hueSaturation', { hue: 120 });
    out.adjChanges = !same(snap(img), before);
    img.setAdjustment(adj, { hue: 0 });
    out.adjIdentity = same(snap(img), before);
    img.removeLayer(adj);
    img.moveLayer(t, 10, 5);
    out.textMoved = [img.layers.find(l => l.id === t).text.x, img.layers.find(l => l.id === t).text.y];
    img.setLayer(t, { styles: { dropShadow: { enabled: true, color: '#000000', opacity: 0.8, angle: 120, distance: 5, size: 4 } } });
    out.styled = !!img.layers.find(l => l.id === t).styles;

    // errors become exceptions
    const one = create(10, 10);
    try { one.mergeDown(); out.mergeErr = 'no error'; } catch (e) { out.mergeErr = e instanceof HalftoneError ? e.message : String(e); }
    try { await img.filter('nope'); out.badFilter = 'no error'; } catch (e) { out.badFilter = e instanceof HalftoneError; }
    try { await img.adjust('invert', {}, { layer: t }); out.textAdjust = 'no error'; } catch (e) { out.textAdjust = e.message; }

    // whole-image transforms
    const tr = create(40, 20, { background: '#000' });
    tr.draw(x => { x.fillStyle = '#fff'; x.fillRect(0, 0, 10, 20); });
    tr.flip('horizontal'); out.flipped = [px(tr, 35, 5)[0], px(tr, 5, 5)[0]];
    tr.rotate(90); out.rotated = [tr.width, tr.height];
    tr.resize(40); out.resized = [tr.width, tr.height];
    tr.crop({ x: 0, y: 0, w: 10, h: 10 }); out.cropped = [tr.width, tr.height];
    tr.resizeCanvas(20, 20, 'top-left'); out.canvasResized = [tr.width, tr.height];
    out.trUndo = tr.history.steps.length;
    while (tr.history.index > 1) tr.undo(); // keep the first step (the draw)
    out.trBack = [tr.width, tr.height, px(tr, 5, 5)[0]];

    // batch = one undo step
    const bt = create(20, 20);
    const bs = snap(bt);
    const bgId = bt.layers[0].id;
    await bt.batch('Look', async b => { await b.adjust('invert'); b.addText({ text: 'x', size: 8 }); await b.filter('pixelate', { size: 4 }, { layer: bgId }); });
    out.batchSteps = bt.history.steps;
    bt.undo(); out.batchUndo = same(snap(bt), bs) && bt.layers.length === 1;
    bt.redo(); out.batchRedo = bt.layers.length === 2;

    // export → open round trips
    const png = await img.toBlob('png');
    const re = await open(png);
    out.pngRound = same(snap(re), snap(img));
    const jpg = await img.toBlob('jpeg', { quality: 0.95 });
    out.jpgType = jpg.type;
    out.jpgNear = near(px(await open(jpg), 150, 10), px(img, 150, 10), 6);
    const psd = await img.toBlob('psd');
    const fromPsd = await open(new File([psd], 'a.psd'));
    out.psdLayers = fromPsd.layers.map(l => l.kind);
    const proj = await img.toBlob('halftone');
    const fromProj = await open(new File([proj], 'a.halftone'));
    out.projLayers = fromProj.layers.map(l => l.kind);
    out.projSame = same(snap(fromProj), snap(img));
    out.webpScaled = (await open(await img.toBlob('webp', { scale: 0.5 }))).width;
    for (const f of ['gif', 'bmp', 'tiff', 'svg', 'pdf']) out['fmt_' + f] = (await img.toBlob(f)).size > 0;
    out.tiffBack = (await open(new File([await img.toBlob('tiff')], 'x.tif'))).width;
    out.dataUrl = (await img.toDataURL('png')).startsWith('data:image/png');

    // other sources: canvas, ImageData, URL, addImage, masks, clone
    const c = document.createElement('canvas'); c.width = 30; c.height = 20; c.getContext('2d').fillStyle = '#0f0'; c.getContext('2d').fillRect(0, 0, 30, 20);
    const fromCanvas = await open(c); out.fromCanvas = [fromCanvas.width, px(fromCanvas, 1, 1)];
    const fromData = await open(fromCanvas.toImageData()); out.fromData = px(fromData, 1, 1);
    const fromUrl = await open(URL.createObjectURL(png)); out.fromUrl = fromUrl.width;
    const placed = await img.addImage(c, { x: 0, y: 0, name: 'Green' });
    out.placed = [img.layers.find(l => l.id === placed).name, px(img, 1, 1)];
    await img.addMask(placed, 'hide'); out.masked = px(img, 1, 1)[1] !== 255 || px(img, 1, 1)[0] !== 0;
    img.removeMask(placed); out.unmasked = px(img, 1, 1);
    const cl = img.clone(); cl.flatten();
    out.cloneIndependent = cl.layers.length === 1 && img.layers.length > 1 && same(snap(cl), snap(img));
    const dup = img.duplicateLayer(placed); out.dup = img.layers.some(l => l.id === dup);
    const grp = img.group([placed, dup], { name: 'G' }); out.group = img.layers.find(l => l.id === grp).children.length;

    // magic wand and mask selection
    const mw = create(40, 40, { background: '#ffffff' }); mw.draw(x => { x.fillStyle = '#000'; x.fillRect(10, 10, 10, 10); });
    mw.selectColorAt(15, 15, { tolerance: 10 }); mw.fill('#ff0000');
    out.wand = [px(mw, 15, 15), px(mw, 30, 30)];

    // events
    let n = 0; const off = mw.on('change', () => n++); mw.fill('#00f'); off(); mw.fill('#0f0');
    out.events = n;
    return out;
  });

  const r = results;
  const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
  eq('create size', r.size, [200, 100]);
  eq('create background', r.bgPixel, [255, 0, 0, 255]);
  eq('one layer', r.layerCount, 1);
  eq('invert', r.inverted, [0, 255, 255, 255]);
  ok('undo restores exact pixels', r.undoInvert);
  ok('redo', r.redoInvert);
  ok('filter in the worker = ops in the page', r.filterMatchesOps);
  ok('curves = ops', r.curvesMatchesOps);
  ok('selection made', r.hasSel);
  eq('fill inside selection', r.fillInside, [0, 0, 255, 255]);
  eq('fill leaves outside', r.fillOutside, [255, 0, 0, 255]);
  eq('adjust inside selection', r.invInside, [255, 255, 0, 255]);
  eq('adjust leaves outside', r.invOutside, [255, 0, 0, 255]);
  eq('text layer', r.textKind, 'text');
  ok('text bounds', r.textBounds.w > 50 && r.textBounds.x === 60, JSON.stringify(r.textBounds));
  eq('setText', r.textEdited, 'Hello world');
  eq('shape drawn', r.shapePixel, [0, 255, 0, 255]);
  eq('layer props', r.shapeInfo, { opacity: 0.5, blend: 'multiply' });
  eq('hidden layer not drawn', r.hiddenPixel, [255, 0, 0, 255]);
  ok('adjustment layer changes the image', r.adjChanges);
  ok('adjustment layer back to identity', r.adjIdentity);
  eq('moveLayer moves text', r.textMoved, [70, 35]);
  ok('styles set', r.styled);
  eq('mergeDown error', r.mergeErr, 'There is no layer below to merge into');
  ok('unknown filter throws HalftoneError', r.badFilter === true);
  ok('adjusting a text layer explains why', /pixel layer/.test(r.textAdjust), r.textAdjust);
  eq('flip', r.flipped, [255, 0]);
  eq('rotate 90', r.rotated, [20, 40]);
  eq('resize keeps aspect', r.resized, [40, 80]);
  eq('crop', r.cropped, [10, 10]);
  eq('resizeCanvas', r.canvasResized, [20, 20]);
  eq('one undo step per transform (+ draw)', r.trUndo, 6);
  eq('undo all transforms', r.trBack, [40, 20, 255]);
  eq('batch is one step', r.batchSteps, ['Look']);
  ok('batch undo', r.batchUndo);
  ok('batch redo', r.batchRedo);
  ok('png round trip is exact', r.pngRound);
  eq('jpeg type', r.jpgType, 'image/jpeg');
  ok('jpeg close', r.jpgNear);
  ok('psd keeps text layer', r.psdLayers.includes('text') && r.psdLayers.length >= 3, JSON.stringify(r.psdLayers));
  ok('.halftone keeps layers', JSON.stringify(r.projLayers) === JSON.stringify(['raster', 'text', 'shape']), JSON.stringify(r.projLayers));
  ok('.halftone reopens pixel-identical', r.projSame);
  eq('export scale', r.webpScaled, 100);
  for (const f of ['gif', 'bmp', 'tiff', 'svg', 'pdf']) ok('export ' + f, r['fmt_' + f]);
  eq('tiff reopens', r.tiffBack, 200);
  ok('toDataURL', r.dataUrl);
  eq('open canvas', r.fromCanvas, [30, [0, 255, 0, 255]]);
  eq('open ImageData', r.fromData, [0, 255, 0, 255]);
  eq('open URL', r.fromUrl, 200);
  eq('addImage', r.placed, ['Green', [0, 255, 0, 255]]);
  ok('hide mask hides', r.masked);
  eq('removeMask shows again', r.unmasked, [0, 255, 0, 255]);
  ok('clone is independent', r.cloneIndependent);
  ok('duplicateLayer', r.dup);
  eq('group', r.group, 2);
  eq('magic wand selection', r.wand, [[255, 0, 0, 255], [255, 255, 255, 255]]);
  ok('events + unsubscribe', r.events >= 1 && r.events < 4, String(r.events));
  // On-device background removal, all files self-hosted (no CDN).
  const ai = await page.evaluate(async (haveIsnet) => {
    const { create, configureAI, subjectMask, HalftoneError } = window.H;
    configureAI({ baseUrl: './ai/', threads: 4 });
    const scene = () => {
      const img = create(320, 240, { background: '#d8dde3' });
      img.draw(x => { x.fillStyle = '#c03a2b'; x.beginPath(); x.arc(160, 120, 70, 0, 7); x.fill(); x.fillStyle = '#1d2a44'; x.fillRect(135, 60, 50, 30); });
      return img;
    };
    const alphaAt = (m, x, y) => m.getContext('2d').getImageData(x, y, 1, 1).data[3];
    const out = { isolated: crossOriginIsolated };
    const img = scene(), id = img.layers[0].id;
    const progress = [];
    let t0 = performance.now();
    await img.removeBackground(id, { onProgress: p => progress.push(p.stage) });
    out.fastMs = Math.round(performance.now() - t0);
    out.stages = [...new Set(progress)];
    const info = img.layers[0];
    out.hasMask = info.hasMask;
    const mask = img.doc.active.mask;
    out.fast = [alphaAt(mask, 160, 120), alphaAt(mask, 5, 5)];
    out.composite = [Array.from(img.toImageData().data.slice((5 * 320 + 5) * 4, (5 * 320 + 5) * 4 + 4))[3], img.toImageData().data[(120 * 320 + 160) * 4 + 3]];
    img.undo(); out.undone = !img.layers[0].hasMask;
    await img.removeBackground(id, { apply: true });
    out.applied = [img.toImageData().data[(5 * 320 + 5) * 4 + 3], img.toImageData().data[(120 * 320 + 160) * 4 + 3], img.layers[0].hasMask];
    const s = scene();
    out.selected = await s.selectSubject();
    const sel = s.getSelectionMask(); out.sel = sel && [alphaAt(sel, 160, 120), alphaAt(sel, 5, 5)];
    const m = await subjectMask(s.renderLayer(s.layers[0].id));
    out.topLevel = m && [m.width, m.height, alphaAt(m, 160, 120), alphaAt(m, 5, 5)];
    try { await subjectMask(m, { model: 'huge' }); } catch (e) { out.badModel = e instanceof HalftoneError; }
    const t = create(50, 50); t.addText({ text: 'x', x: 1, y: 1, size: 10, color: '#000' });
    try { await t.removeBackground(); } catch (e) { out.textErr = e.message; }
    if (haveIsnet) {
      const q = scene(); t0 = performance.now();
      await q.removeBackground(undefined, { model: 'quality' });
      out.qualityMs = Math.round(performance.now() - t0);
      const qm = q.doc.active.mask; out.quality = [alphaAt(qm, 160, 120), alphaAt(qm, 5, 5)];
    }
    return out;
  }, haveIsnet);
  console.log('      ai', JSON.stringify(ai));
  const fg = a => a[0] >= 200 && a[1] <= 30;
  ok('page is cross-origin isolated', ai.isolated);
  ok('removeBackground adds a mask', ai.hasMask);
  ok('fast model: subject kept, background hidden', fg(ai.fast), JSON.stringify(ai.fast));
  ok('composite shows the subject only', ai.composite[0] === 0 && ai.composite[1] > 200, JSON.stringify(ai.composite));
  ok('progress reported', ai.stages.includes('run'), JSON.stringify(ai.stages));
  ok('removeBackground undo', ai.undone);
  ok('apply: true deletes the background pixels', ai.applied[0] === 0 && ai.applied[1] > 200 && ai.applied[2] === false, JSON.stringify(ai.applied));
  ok('selectSubject', ai.selected && fg(ai.sel), JSON.stringify(ai.sel));
  ok('subjectMask on any image', ai.topLevel && ai.topLevel[0] === 320 && fg(ai.topLevel.slice(2)), JSON.stringify(ai.topLevel));
  ok('unknown model throws HalftoneError', ai.badModel === true);
  ok('text layer explains why', /pixel layer/.test(ai.textErr || ''), ai.textErr);
  if (haveIsnet) ok('high-detail model (ISNet, split into parts)', ai.quality && fg(ai.quality), JSON.stringify(ai.quality));
  ok('AI files loaded from the site, not a CDN', !requests.some(u => !u.startsWith(URL_) && !u.startsWith('blob:') && !u.startsWith('data:')), requests.filter(u => !u.startsWith(URL_)).join(' '));
  const realErrs = errs.filter(e => !/Failed to load resource/.test(e)); // reported with their URL by the response handler
  ok('filters ran in the inlined worker', workers > 0);
  ok('no page errors', realErrs.length === 0, realErrs.join('\n'));
} finally {
  await browser.close();
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(`package: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
