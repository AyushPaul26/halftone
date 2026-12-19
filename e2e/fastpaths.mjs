// The fast compositing paths must give exactly the bytes of the plain reference paths
// (RENDER.setRenderReference(true)):
// - adjustment layers: every type, with opacity, masks, clipping and transparent pixels;
// - content bounds: every blend mode with sparse, offset, masked, grouped and clipped layers.
// HASHES=out.json writes a hash per case; GOLDEN=file.json compares against such a file (for
// checking a change against an older build).
// Usage: npm run build && npx vite preview --port 4173 &  then  npm run e2e:fast
import { readFileSync, writeFileSync } from 'node:fs';
import { openPage } from './lib.mjs';
const { browser, page: p, errs } = await openPage();
const res = await p.evaluate(async () => {
  const { ADJUSTMENTS, DOCM, RENDER } = window.__halftone;
  const W = 523, H = 389;
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const ctx = c => c.getContext('2d', { willReadFrequently: true });
  const L = (kind, name) => DOCM.newLayer(kind, W, H, name);
  // background: random noise with varied alpha (incl. fully transparent and opaque rows)
  const noise = L('raster', 'Noise'); {
    const img = new ImageData(W, H), d = img.data;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      d[i] = rnd() * 256; d[i + 1] = rnd() * 256; d[i + 2] = rnd() * 256;
      d[i + 3] = y < 40 ? 0 : y < 80 ? rnd() * 256 : y < 100 ? (x & 255) : 255;
    }
    ctx(noise.canvas).putImageData(img, 0, 0);
  }
  const gradMask = () => { const m = document.createElement('canvas'); m.width = W; m.height = H; const x = ctx(m);
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#fff'); g.addColorStop(0.5, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.clearRect(W * 0.7, 0, 40, H); return m; };
  const paramSets = a => {
    const def = a.defaults(), r = { ...def };
    for (const pd of a.params) r[pd.key] = pd.step ? +(pd.min + rnd() * (pd.max - pd.min)).toFixed(3) : Math.round(pd.min + rnd() * (pd.max - pd.min));
    if (a.type === 'curves') { r.rgb = [[0, 10], [70, 50], [190, 220], [255, 240]]; r.r = [[0, 0], [128, 160], [255, 255]]; r.g = [[0, 30], [255, 200]]; r.b = [[0, 0], [60, 90], [255, 255]]; }
    const out = [['def', def], ['rnd', r]];
    if (a.type === 'hueSaturation') out.push(['colorize', { ...r, colorize: 1 }]);
    return out;
  };
  const hash = c => { const d = ctx(c).getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
  const cases = {};
  for (const a of ADJUSTMENTS) for (const [pn, params] of paramSets(a)) for (const variant of ['plain', 'opacity', 'mask', 'clip', 'clipMask']) {
    const d = new DOCM.Doc(W, H, 't');
    const adj = L('adjustment', a.label); adj.adjust = { type: a.type, params };
    if (variant === 'opacity') adj.opacity = 0.63;
    if (variant === 'mask' || variant === 'clipMask') { adj.mask = gradMask(); adj.maskEnabled = true; adj.opacity = 0.9; }
    if (variant.startsWith('clip')) {
      const base = L('raster', 'Base'); const x = ctx(base.canvas); x.drawImage(noise.canvas, 0, 0);
      x.globalCompositeOperation = 'destination-in'; x.fillStyle = 'rgba(0,0,0,0.7)'; x.beginPath(); x.ellipse(W / 2, H / 2, W / 3, H / 3, 0, 0, 7); x.fill();
      adj.clip = true;
      const grp = L('group', 'G'); grp.children = [base, adj];
      d.layers.push(noise, grp);
    } else d.layers.push(noise, adj);
    const k = `${a.type}/${pn}/${variant}`;
    RENDER.setRenderReference?.(false);
    const fast = hash(RENDER.compositeNew(d));
    let ref = null;
    if (RENDER.setRenderReference) { RENDER.setRenderReference(true); ref = hash(RENDER.compositeNew(d)); RENDER.setRenderReference(false); }
    cases[k] = { fast, ref };
  }
  // content bounds: every blend mode
  RENDER.setBoundsScanMin(0);
  const { BLEND_MODES } = DOCM;
  const disc = (name, cx, cy, r, color) => { const l = L('raster', name); const x = ctx(l.canvas); const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); return l; };
  for (const [name, blend] of BLEND_MODES) for (const variant of ['plain', 'masked', 'group']) {
    const d = new DOCM.Doc(W, H, 't');
    const a = disc('A', W * 0.3, H * 0.4, 90, 'rgba(250,40,120,0.9)'); a.blend = blend; a.opacity = 0.7;
    const off = DOCM.newLayer('raster', 61, 47, 'Off'); off.x = W - 40; off.y = 13; off.blend = blend;
    { const x = ctx(off.canvas); x.fillStyle = 'rgba(40,200,90,0.8)'; x.fillRect(0, 0, 61, 47); x.clearRect(5, 5, 20, 20); }
    const empty = L('raster', 'Empty'); empty.blend = blend;
    if (variant === 'masked') { a.mask = gradMask(); a.maskEnabled = true; }
    if (variant === 'group') {
      const base = disc('Base', W * 0.6, H * 0.6, 120, 'rgba(30,60,220,0.8)');
      const cl = disc('Clipped', W * 0.65, H * 0.5, 100, 'rgba(255,220,0,1)'); cl.clip = true; cl.blend = blend;
      const grp = L('group', 'G'); grp.blend = blend; grp.opacity = 0.85; grp.children = [base, cl, a];
      d.layers.push(noise, grp, off, empty);
    } else d.layers.push(noise, a, off, empty);
    const fast = hash(RENDER.compositeNew(d));
    RENDER.setRenderReference(true); const ref = hash(RENDER.compositeNew(d)); RENDER.setRenderReference(false);
    cases[`blend/${name}/${variant}`] = { fast, ref };
  }
  RENDER.setBoundsScanMin(1 << 20);
  return cases;
});
let failed = 0;
const golden = process.env.GOLDEN ? JSON.parse(readFileSync(process.env.GOLDEN, 'utf8')) : null;
for (const [k, { fast, ref }] of Object.entries(res)) {
  const bad = (ref && ref !== fast) || (golden && k in golden && golden[k] !== fast);
  if (bad) { failed++; console.log('FAIL', k, JSON.stringify({ fast, ref, golden: golden?.[k] })); }
}
console.log(`${Object.keys(res).length - failed}/${Object.keys(res).length} fast-path cases identical${golden ? ' (vs golden)' : ''}`);
if (process.env.HASHES) writeFileSync(process.env.HASHES, JSON.stringify(Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.fast])), null, 1));
if (errs.length) { console.log('ERRORS', errs); failed++; }
await browser.close();
process.exit(failed ? 1 : 0);
