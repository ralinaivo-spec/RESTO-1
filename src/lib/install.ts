// Installation de l'application (« Ajouter à l'écran d'accueil ») et mises à jour.
import { useSyncExternalStore } from 'react';

let prompt: any = null;
let updateReady: ServiceWorker | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let installed = false;
/** Installée sur cet appareil mais ouverte ici dans un onglet du navigateur (l'icône existe déjà). */
let installedApp = false;
const INSTALLED_KEY = 'resto1Installed';
let snap = { canPrompt: false, update: false, installed: false, installedApp: false };
const refresh = () => { snap = { canPrompt: !!prompt, update: !!updateReady || pendingReload, installed: installed || isStandalone(), installedApp: installedApp && !isStandalone() }; emit(); };

export function useInstallState() {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => snap);
}

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;

/** Aide à afficher selon l'appareil quand le navigateur n'ouvre pas lui-même sa fenêtre d'installation. */
export type InstallHelpKind = 'ios' | 'ipad' | 'ios-other' | 'android' | 'desktop' | 'mac-safari' | 'firefox';
export function installHelpKind(): InstallHelpKind {
  const ua = navigator.userAgent;
  if (platform() === 'ios') return !isIosSafari() ? 'ios-other' : isIPad() ? 'ipad' : 'ios';
  if (/Firefox\//.test(ua) && !/Android/.test(ua)) return 'firefox';
  if (platform() === 'android') return 'android';
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\//.test(ua)) return 'mac-safari';
  return 'desktop';
}

/** Safari sur iPhone/iPad (seul navigateur iOS qui sait ajouter une application à l'écran d'accueil de façon sûre). */
export const isIosSafari = () => platform() === 'ios' && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);

/**
 * iPad. Depuis iPadOS 13, Safari se présente comme un Mac (« Macintosh », navigator.platform « MacIntel ») :
 * on le reconnaît à son écran tactile (maxTouchPoints > 1), qu'aucun Mac n'a.
 */
export function isIPad(): boolean {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return false;
  if (/iPad/.test(ua)) return true;
  const mac = /Macintosh/.test(ua) || navigator.platform === 'MacIntel';
  return mac && (navigator.maxTouchPoints ?? 0) > 1;
}

export function platform(): 'ios' | 'android' | 'desktop' {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua) || isIPad()) return 'ios';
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
let pendingReload = false;
export function applyUpdate() {
  if (!updateReady) { location.reload(); return; }
  updating = true;
  updateReady.postMessage('skipWaiting');
}

// Mise à jour automatique : la nouvelle version s'installe d'elle-même dès que rien n'est en cours
// (pas de panier en caisse, pas de fenêtre ouverte, pas de saisie, pas de modification non enregistrée),
// sinon dès que l'application passe en arrière-plan. Le bouton « Mettre à jour » reste visible en attendant.
const holds = new Set<string>();
/** Signale un travail en cours qui ne doit pas être interrompu par une mise à jour (ex. panier de la caisse). */
export function holdUpdate(key: string, on: boolean) { if (on) holds.add(key); else holds.delete(key); }
export function safeToReload() {
  if (holds.size) return false;
  if (document.querySelector('.sheet-back, .savebar')) return false;
  const a = document.activeElement as HTMLElement | null;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && (a as HTMLInputElement).value) return false;
  return true;
}
let autoTimer: ReturnType<typeof setInterval> | null = null;
function autoApply() {
  if (!updateReady || updating) return;
  if (document.visibilityState === 'hidden' || safeToReload()) { applyUpdate(); return; }
  if (!autoTimer) {
    autoTimer = setInterval(() => { if (!updateReady || updating) { clearInterval(autoTimer!); autoTimer = null; } else if (safeToReload()) applyUpdate(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autoApply(); });
  }
}

/** Enregistre le service worker (fonctionnement hors ligne) et surveille les nouvelles versions. */
export function initPwa() {
  if ((window as any).__resto1Bip) { prompt = (window as any).__resto1Bip; try { localStorage.removeItem('resto1Installed'); } catch { /* */ } }
  refresh();
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; installedApp = false; try { localStorage.removeItem(INSTALLED_KEY); } catch { /* */ } refresh(); });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', refresh);
  window.addEventListener('appinstalled', () => { prompt = null; installedApp = true; try { localStorage.setItem(INSTALLED_KEY, new Date().toISOString()); } catch { /* */ } refresh(); });
  try { installedApp = !!localStorage.getItem(INSTALLED_KEY); } catch { /* */ }
  if (isStandalone()) { try { localStorage.setItem(INSTALLED_KEY, new Date().toISOString()); } catch { /* */ } }
  // Chrome sait dire si l'application est déjà installée (manifest : related_applications).
  (navigator as any).getInstalledRelatedApps?.().then((apps: unknown[]) => { if (apps?.length) { installedApp = true; refresh(); } }).catch(() => {});
  if (!('serviceWorker' in navigator)) return;
  // Rechargement seulement quand la personne a demandé la mise à jour (jamais à la toute première installation,
  // ce qui ferait perdre une saisie en cours).
  // La nouvelle version prend la main d'elle-même : on recharge la page dès que rien n'est en cours,
  // sinon dès que l'application passe en arrière-plan (le bouton « Mettre à jour » reste visible en attendant).
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller;
  const reload = () => { if (!reloading) { reloading = true; location.reload(); } };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController && !updating) return; // toute première installation : rien à recharger
    if (updating || document.visibilityState === 'hidden' || safeToReload()) return reload();
    updateReady = null; pendingReload = true; refresh();
    const t = setInterval(() => { if (safeToReload()) { clearInterval(t); reload(); } }, 5000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') reload(); });
  });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const watch = (w: ServiceWorker | null) => {
      if (!w) return;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { updateReady = w; refresh(); autoApply(); } });
    };
    if (reg.waiting && navigator.serviceWorker.controller) { updateReady = reg.waiting; refresh(); autoApply(); }
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    // Recherche d'une nouvelle version : à l'ouverture, au retour sur l'application, puis toutes les 30 minutes.
    const check = () => reg.update().catch(() => {});
    check();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    window.addEventListener('online', check);
    setInterval(check, 30 * 60000);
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

/** Cherche tout de suite une nouvelle version (Paramètres › Système). Renvoie vrai si une mise à jour arrive. */
export async function checkForUpdate(): Promise<boolean> {
  const reg = await navigator.serviceWorker?.getRegistration?.();
  if (!reg) return false;
  await reg.update();
  return !!(reg.installing || reg.waiting);
}
