// Navigation (reprise de TSENA-1) : adresse après le #, flèche « Retour » quand on est passé d'un écran à un autre
// par un lien (et pas par le menu), position dans la page retrouvée en revenant à une liste.
import { useSyncExternalStore } from 'react';

const subs = new Set<() => void>();
const cur = () => location.hash.replace(/^#/, '') || '/';
let trail: string[] = [];
let lastRoute = cur();
let viaMenu = false;
/** À appeler sur un clic dans le menu : l'historique « Retour » repart de zéro. */
export const markMenuNav = () => { viaMenu = true; };

const section = (r: string) => '/' + (r.split('?')[0].split('/')[1] || '');
const scrollAt = new Map<string, number>();
let scrollRoute = cur();
let prevRoutes: string[] = [scrollRoute];
if (typeof window !== 'undefined') {
  window.addEventListener('scroll', () => { scrollAt.set(scrollRoute, window.scrollY); }, { passive: true });
  window.addEventListener('hashchange', () => {
    const r = cur();
    scrollRoute = r;
    if (viaMenu) trail = [];
    else if (trail[trail.length - 1] === r) trail.pop();                 // retour arrière
    else if (section(r) !== section(lastRoute)) trail.push(lastRoute);    // changement d'écran par un lien
    viaMenu = false; lastRoute = r;
    subs.forEach((f) => f());
  });
}

export function useRoute(): string {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, cur);
}
/** Écran précédent, si on est arrivé ici par un lien depuis un autre écran. */
export function useBackTarget(): string | undefined { useRoute(); return trail[trail.length - 1]; }
export function navigate(path: string) { location.hash = path; }
/** Change l'adresse de l'écran actuel sans changer d'écran (ex. semaine choisie), pour que « Retour » y revienne. */
export function replaceRoute(path: string) {
  if (cur() === path) return;
  history.replaceState(history.state, '', '#' + path);
  scrollAt.set(path, scrollAt.get(scrollRoute) ?? window.scrollY);
  scrollRoute = path; lastRoute = path;
}

/** À chaque changement d'écran : remonte en haut, sauf en revenant à un écran déjà vu (retour arrière). */
export function restoreScroll(route: string) {
  const back = prevRoutes[prevRoutes.length - 2] === route;
  prevRoutes = [...prevRoutes.slice(-5), route];
  scrollRoute = route;
  const y = back ? scrollAt.get(route) ?? 0 : 0;
  window.scrollTo(0, 0);
  if (y) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
}
