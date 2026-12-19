import { createCanvas, ctx2d, el, hexToRgb, hsvToRgb, rgbToHex, rgbToHsv, clamp } from '../core/util';
import { dialog } from './dialog';

const recent: string[] = JSON.parse(localStorage.getItem('ht-recent-colors') || '[]');

export function pickColorDialog(initial: string, title = 'Color', onLive?: (c: string) => void): Promise<string | null> {
  return new Promise(res => {
    const c0 = hexToRgb(initial);
    let { h, s, v } = rgbToHsv(c0.r, c0.g, c0.b);
    const SV = 220;
    const sv = createCanvas(SV, SV); sv.className = 'cp-sv';
    const hue = createCanvas(18, SV); hue.className = 'cp-hue';
    const prevNew = el('div', { class: 'cp-swatch' }), prevOld = el('div', { class: 'cp-swatch', style: { background: initial } });
    const hex = el('input', { class: 'num wide', value: initial }) as HTMLInputElement;
    const rgbIn = ['R', 'G', 'B'].map(() => el('input', { type: 'number', min: 0, max: 255, class: 'num' }) as HTMLInputElement);
    const hsvIn = ['H', 'S', 'B'].map((_, i) => el('input', { type: 'number', min: 0, max: i ? 100 : 360, class: 'num' }) as HTMLInputElement);
    const cur = () => { const c = hsvToRgb(h, s, v); return rgbToHex(c.r, c.g, c.b); };
    const draw = () => {
      const x = ctx2d(sv);
      const base = hsvToRgb(h, 1, 1);
      x.fillStyle = `rgb(${base.r},${base.g},${base.b})`; x.fillRect(0, 0, SV, SV);
      let g = x.createLinearGradient(0, 0, SV, 0); g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, SV, SV);
      g = x.createLinearGradient(0, 0, 0, SV); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, SV, SV);
      x.strokeStyle = v > 0.5 ? '#000' : '#fff'; x.lineWidth = 1.5; x.beginPath(); x.arc(s * SV, (1 - v) * SV, 6, 0, 7); x.stroke();
      const hx = ctx2d(hue);
      const hg = hx.createLinearGradient(0, 0, 0, SV);
      for (let i = 0; i <= 6; i++) { const c = hsvToRgb((i / 6) * 359.99, 1, 1); hg.addColorStop(i / 6, `rgb(${c.r},${c.g},${c.b})`); }
      hx.fillStyle = hg; hx.fillRect(0, 0, 18, SV);
      hx.fillStyle = '#fff'; hx.strokeStyle = '#000'; const hy = (h / 360) * SV; hx.fillRect(0, hy - 2, 18, 4); hx.strokeRect(0.5, hy - 2.5, 17, 5);
      const col = cur(), rgb = hexToRgb(col);
      prevNew.style.background = col;
      if (document.activeElement !== hex) hex.value = col;
      [rgb.r, rgb.g, rgb.b].forEach((n, i) => { if (document.activeElement !== rgbIn[i]) rgbIn[i].value = String(n); });
      [Math.round(h), Math.round(s * 100), Math.round(v * 100)].forEach((n, i) => { if (document.activeElement !== hsvIn[i]) hsvIn[i].value = String(n); });
      onLive?.(col);
    };
    const drag = (cv: HTMLCanvasElement, fn: (x: number, y: number) => void) => {
      cv.addEventListener('pointerdown', e => {
        try { cv.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        const go = (ev: PointerEvent) => { const r = cv.getBoundingClientRect(); fn(clamp(ev.clientX - r.left, 0, r.width) / r.width, clamp(ev.clientY - r.top, 0, r.height) / r.height); draw(); };
        go(e);
        const mv = (ev: PointerEvent) => go(ev);
        const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); };
        cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up);
      });
    };
    drag(sv, (x, y) => { s = x; v = 1 - y; });
    drag(hue, (_, y) => { h = Math.min(359.99, y * 360); });
    const setHex = (hx: string) => { if (!/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(hx)) return; const c = hexToRgb(hx); ({ h, s, v } = rgbToHsv(c.r, c.g, c.b)); draw(); };
    hex.addEventListener('input', () => setHex(hex.value));
    rgbIn.forEach(i => i.addEventListener('input', () => { const [r, g, b] = rgbIn.map(x => clamp(+x.value || 0, 0, 255)); ({ h, s, v } = rgbToHsv(r, g, b)); draw(); }));
    hsvIn.forEach(i => i.addEventListener('input', () => { h = clamp(+hsvIn[0].value || 0, 0, 359.99); s = clamp(+hsvIn[1].value || 0, 0, 100) / 100; v = clamp(+hsvIn[2].value || 0, 0, 100) / 100; draw(); }));
    const rec = el('div', { class: 'cp-recent' }, ...recent.map(c => el('button', { class: 'cp-chip', style: { background: c }, title: c, onclick: () => setHex(c) })));
    const eyedrop = (window as any).EyeDropper ? el('button', { class: 'btn', onclick: async () => { try { const r = await new (window as any).EyeDropper().open(); setHex(r.sRGBHex); } catch {} } }, 'Pick from screen') : null;
    const body = el('div', { class: 'cp' }, sv, hue,
      el('div', { class: 'cp-side' },
        el('div', { class: 'cp-prev' }, prevNew, prevOld),
        el('label', { class: 'row' }, el('span', {}, 'Hex'), hex),
        el('div', { class: 'cp-grid' }, ...['H', 'S', 'B'].flatMap((l, i) => [el('span', {}, l), hsvIn[i]]), ...['R', 'G', 'B'].flatMap((l, i) => [el('span', {}, l), rgbIn[i]])),
        eyedrop));
    draw();
    dialog(title, [body, rec], {
      onOk: () => { const c = cur(); const i = recent.indexOf(c); if (i >= 0) recent.splice(i, 1); recent.unshift(c); recent.length = Math.min(recent.length, 16); localStorage.setItem('ht-recent-colors', JSON.stringify(recent)); res(c); },
      onCancel: () => { onLive?.(initial); res(null); },
    });
  });
}
