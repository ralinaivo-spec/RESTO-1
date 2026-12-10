// Installation de l'application (« Ajouter à l'écran d'accueil ») et mises à jour.
import { useSyncExternalStore } from 'react';

let prompt: any = null;
let updateReady: ServiceWorker | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let snap = { canPrompt: false, update: false };
const refresh = () => { snap = { canPrompt: !!prompt, update: !!updateReady }; emit(); };

export function useInstallState() {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => snap);
}

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;

export function platform(): 'ios' | 'android' | 'desktop' {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

export async function promptInstall(): Promise<boolean> {
  if (!prompt) return false;
  prompt.prompt();
  const res = await prompt.userChoice.catch(() => null);
  prompt = null; refresh();
  return res?.outcome === 'accepted';
}

let updating = false;
export function applyUpdate() {
  if (!updateReady) { location.reload(); return; }
  updating = true;
  updateReady.postMessage('skipWaiting');
}

/** Enregistre le service worker (fonctionnement hors ligne) et surveille les nouvelles versions. */
export function initPwa() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; refresh(); });
  window.addEventListener('appinstalled', () => { prompt = null; refresh(); });
  if (!('serviceWorker' in navigator)) return;
  // Rechargement seulement quand la personne a demandé la mise à jour (jamais à la toute première installation,
  // ce qui ferait perdre une saisie en cours).
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating && !reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const watch = (w: ServiceWorker | null) => {
      if (!w) return;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { updateReady = w; refresh(); } });
    };
    if (reg.waiting && navigator.serviceWorker.controller) { updateReady = reg.waiting; refresh(); }
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    setInterval(() => reg.update().catch(() => {}), 30 * 60000);
  }).catch(() => { /* hors ligne au premier chargement, ou navigation privée */ });
}

/** Demande au navigateur de ne jamais effacer les données de RESTO-1 (stockage « persistant »). */
export async function persistStorage(): Promise<boolean> {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch { return false; }
}
export async function storageInfo() {
  let persisted = false, usage = 0, quota = 0;
  try { persisted = (await navigator.storage?.persisted?.()) ?? false; } catch { /* */ }
  try { const e = await navigator.storage?.estimate?.(); usage = e?.usage ?? 0; quota = e?.quota ?? 0; } catch { /* */ }
  return { persisted, usage, quota };
}
