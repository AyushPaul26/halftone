// Installable, offline Halftone: service worker registration and updates, the install prompt,
// and files handed to the installed app by the operating system ("Open with Halftone").
import { app } from './core/app';
import { el } from './core/util';
import { openHandles } from './io/fsa';
import { writeSession } from './io/storage';

let installEvent: BeforeInstallPromptEvent | null = null;
let updateAccepted = false;

/** True once the user has asked to reload into a new version (their work is already in the autosave). */
export const isUpdating = () => updateAccepted;
export const canInstall = () => !!installEvent;
export async function install() {
  const e = installEvent; if (!e) return;
  installEvent = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') app.toast('Halftone is installed. It works offline too.');
}
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches;

function updateBanner(worker: ServiceWorker) {
  if (document.querySelector('.update-banner')) return;
  const bar = el('div', { class: 'update-banner', role: 'status' },
    el('span', {}, 'A new version of Halftone is ready.'),
    el('button', { class: 'btn primary', onclick: async () => {
      bar.remove(); updateAccepted = true;
      // Keep unsaved images: write them to the autosave now, so the restore prompt offers them after the reload.
      if (app.docs.some(d => d.dirty)) await writeSession(app.docs).catch(() => {});
      worker.postMessage('skip-waiting');
    } }, 'Reload'),
    el('button', { class: 'btn', onclick: () => bar.remove() }, 'Later'));
  document.body.append(bar);
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  let reg: ServiceWorkerRegistration;
  try { reg = await navigator.serviceWorker.register('./sw.js'); }
  catch (e) { console.warn('Offline mode unavailable:', e); return; }   // e.g. inside a sandboxed iframe

  const watch = (w: ServiceWorker | null) => {
    if (!w) return;
    const check = () => { if (w.state === 'installed' && navigator.serviceWorker.controller) updateBanner(w); };
    check(); w.addEventListener('statechange', check);
  };
  watch(reg.waiting); watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));

  // When the user accepts an update, the new worker takes control; reload once to run the new code.
  // (The first install also changes controller, but that's the same code, so no reload then.)
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateAccepted || reloading) return;
    reloading = true; location.reload();
  });
  // Long-lived installed windows: look for a new version every hour and whenever we come back online.
  setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  addEventListener('online', () => reg.update().catch(() => {}));
}

export function initPWA() {
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e as BeforeInstallPromptEvent; });
  addEventListener('appinstalled', () => { installEvent = null; });
  window.launchQueue?.setConsumer(p => { if (p.files?.length) openHandles(p.files); });
  if (import.meta.env.PROD) {
    if (document.readyState === 'complete') registerServiceWorker();
    else addEventListener('load', () => registerServiceWorker(), { once: true });
  }
}
