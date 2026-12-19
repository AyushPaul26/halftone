// Large-image benchmark: opens a 6000x4000 (24 MP) layered document and times a full composite,
// brush-stroke frames, the stroke commit, undo/redo, and hiding a layer at fit and 100% zoom.
// Usage: npm run build && npx vite preview --port 4173 &  then  npm run bench  (W=/H= to change size)
import { openPage, buildDoc, frames } from './lib.mjs';
const W = +(process.env.W || 6000), H = +(process.env.H || 4000);
const { browser, page: p, errs } = await openPage();
await buildDoc(p, W, H);
const box = await p.locator('.view-canvas').boundingBox();
await p.evaluate(() => {
  const v = window.__halftone.view, orig = v.draw.bind(v);
  window.__frames = [];
  v.draw = () => { const t = performance.now(); orig(); window.__frames.push(performance.now() - t); };
});
const stat = a => { const s = [...a].sort((x, y) => x - y); return { n: s.length, median: +s[Math.floor(s.length / 2)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1) }; };
const res = { size: `${W}x${H}` };
const full = [];
for (let i = 0; i < 3; i++) full.push(await p.evaluate(() => { const v = window.__halftone.view; const t = performance.now(); v.invalidate(); v.flush(); return performance.now() - t; }));
res.fullCompositeMs = stat(full).median;
await p.evaluate(() => { window.__halftone.view.getTool().o.size = 150; window.__frames = []; });
await p.mouse.move(box.x + 300, box.y + 300); await p.mouse.down();
const t0 = Date.now();
for (let i = 1; i <= 60; i++) await p.mouse.move(box.x + 300 + i * 8, box.y + 300 + Math.sin(i / 6) * 120);
await frames(p);
res.strokeWallMs = Date.now() - t0;
res.strokeFrameMs = stat(await p.evaluate(() => window.__frames.splice(0)));
let t = Date.now(); await p.mouse.up(); await frames(p); res.commitMs = Date.now() - t;
t = Date.now(); await p.keyboard.press('Control+z'); await frames(p); res.undoMs = Date.now() - t;
t = Date.now(); await p.keyboard.press('Control+Shift+z'); await frames(p); res.redoMs = Date.now() - t;
// full invalidation (hide a layer): longest single frame, and time until the image is complete
const toggle = async () => {
  await p.evaluate(() => { window.__long = []; if (!window.__lo) { window.__lo = new PerformanceObserver(l => window.__long.push(...l.getEntries().map(e => e.duration))); window.__lo.observe({ entryTypes: ['longtask'] }); } });
  await p.evaluate(() => { window.__frames = []; const d = window.__halftone.app.doc; d.transact('Toggle', () => { d.layers[1].visible = !d.layers[1].visible; }); });
  const t = Date.now();
  await p.waitForFunction(() => { const v = window.__halftone.view; return !v.compDirty && window.__frames.length && !(v.visibleStale && v.visibleStale()); }, null, { timeout: 120000, polling: 20 });
  const visibleMs = Date.now() - t;
  await p.waitForFunction(() => { const v = window.__halftone.view; return !v.compDirty && !(v.stale && v.stale.size) && window.__frames.length; }, null, { timeout: 120000, polling: 50 });
  return { visibleMs, doneMs: Date.now() - t, longestBlockMs: +Math.max(0, ...await p.evaluate(() => window.__long)).toFixed(0) };
};
res.toggleFit = await toggle();
await p.evaluate(() => window.__halftone.view.setZoom(1)); await frames(p);
res.toggleAt100 = await toggle();
console.log(JSON.stringify(res));
if (errs.length) { console.log('ERRORS', errs); process.exitCode = 1; }
await browser.close();
