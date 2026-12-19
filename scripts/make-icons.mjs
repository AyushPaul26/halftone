// Draws Halftone's app icons (original artwork: a diagonal halftone dot ramp) and renders the PNG sizes.
// Run: node scripts/make-icons.mjs   (needs Chrome/Chromium; set CHROME to its path)
import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const OUT = new URL('../public/icons/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const COLORS = ['#ff8a3d', '#ff8a3d', '#4ea1ff', '#4ea1ff', '#9a7dff'];

/** pad = fraction of the canvas kept clear on each side (maskable icons need ~10%+). round = corner radius. */
function icon({ pad, round }) {
  const S = 512, n = 5, inner = S * (1 - 2 * pad), cell = inner / n;
  let dots = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const t = (r + c) / (2 * (n - 1));             // 0 top-left → 1 bottom-right
    const rad = cell * 0.46 * (1 - t * 0.82);
    const cx = S * pad + cell * (c + 0.5), cy = S * pad + cell * (r + 0.5);
    dots += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rad.toFixed(1)}" fill="${COLORS[Math.min(4, Math.round(t * 4))]}" opacity="${(1 - t * 0.45).toFixed(2)}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}"><rect width="${S}" height="${S}" rx="${round}" fill="#17181d"/>${dots}</svg>`;
}

const any = icon({ pad: 0.1, round: 112 });
const maskable = icon({ pad: 0.2, round: 0 });
writeFileSync(new URL('icon.svg', OUT), any);
writeFileSync(new URL('maskable.svg', OUT), maskable);

const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const [svg, size, name] of [[any, 192, 'icon-192.png'], [any, 512, 'icon-512.png'], [maskable, 512, 'maskable-512.png'], [maskable, 180, 'apple-touch-icon.png']]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0;background:transparent}</style><img src="data:image/svg+xml,${encodeURIComponent(svg)}" width="${size}" height="${size}">`);
  await p.waitForTimeout(50);
  await p.screenshot({ path: new URL(name, OUT).pathname, omitBackground: true });
}
await b.close();
console.log('icons written to public/icons/');
