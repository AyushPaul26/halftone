import { el } from '../core/util';

/** Compact label + range + number input bound to obj[key]. */
export function slider(label: string, obj: any, key: string, min: number, max: number, step = 1, onChange?: (v: number) => void, unit = ''): HTMLElement {
  const num = el('input', { type: 'number', min, max, step, value: obj[key], class: 'num' }) as HTMLInputElement;
  const rng = el('input', { type: 'range', min, max, step, value: obj[key] }) as HTMLInputElement;
  const set = (v: number) => {
    if (!Number.isFinite(v)) return;
    v = Math.min(max, Math.max(min, v));
    obj[key] = v; num.value = String(+v.toFixed(3)); rng.value = String(v);
    onChange?.(v);
  };
  rng.addEventListener('input', () => set(+rng.value));
  num.addEventListener('change', () => set(+num.value));
  const w = el('label', { class: 'ctl slider' }, el('span', { class: 'lbl' }, label), rng, num, unit ? el('span', { class: 'unit' }, unit) : null);
  (w as any).setValue = (v: number) => { num.value = String(v); rng.value = String(v); };
  return w;
}

export function numberInput(label: string, obj: any, key: string, min: number, max: number, step = 1, onChange?: (v: number) => void): HTMLElement {
  const num = el('input', { type: 'number', min, max, step, value: obj[key], class: 'num' }) as HTMLInputElement;
  num.addEventListener('change', () => { if (num.value.trim() === '' || !Number.isFinite(+num.value)) { num.value = String(obj[key]); return; } const v = Math.min(max, Math.max(min, +num.value)); obj[key] = v; num.value = String(v); onChange?.(v); });
  return el('label', { class: 'ctl' }, el('span', { class: 'lbl' }, label), num);
}

export function select(label: string, obj: any, key: string, options: [string, any][], onChange?: (v: any) => void): HTMLElement {
  const s = el('select') as HTMLSelectElement;
  options.forEach(([t, v], i) => { const o = el('option', { value: String(i) }, t); if (v === obj[key]) o.selected = true; s.append(o); });
  s.addEventListener('change', () => { const v = options[+s.value][1]; obj[key] = v; onChange?.(v); });
  return el('label', { class: 'ctl' }, label ? el('span', { class: 'lbl' }, label) : null, s);
}

export function checkbox(label: string, obj: any, key: string, onChange?: (v: boolean) => void): HTMLElement {
  const c = el('input', { type: 'checkbox' }) as HTMLInputElement;
  c.checked = !!obj[key];
  c.addEventListener('change', () => { obj[key] = c.checked; onChange?.(c.checked); });
  return el('label', { class: 'ctl check' }, c, el('span', {}, label));
}

export function colorInput(label: string, obj: any, key: string, onChange?: (v: string) => void): HTMLElement {
  const c = el('input', { type: 'color', value: obj[key] }) as HTMLInputElement;
  c.addEventListener('input', () => { obj[key] = c.value; onChange?.(c.value); });
  return el('label', { class: 'ctl' }, label ? el('span', { class: 'lbl' }, label) : null, c);
}

export function button(text: string, onClick: () => void, cls = ''): HTMLButtonElement {
  return el('button', { class: 'btn ' + cls, onclick: onClick }, text) as HTMLButtonElement;
}

/** Segmented control: one of several values. */
export function segmented(obj: any, key: string, options: [string, any, string?][], onChange?: (v: any) => void): HTMLElement {
  const w = el('div', { class: 'seg' });
  const render = () => {
    w.innerHTML = '';
    for (const [t, v, title] of options) {
      const b = el('button', { class: 'seg-btn' + (obj[key] === v ? ' on' : ''), title: title || t, html: t });
      b.addEventListener('click', () => { obj[key] = v; render(); onChange?.(v); });
      w.append(b);
    }
  };
  render();
  return w;
}

export const sep = () => el('div', { class: 'opt-sep' });
