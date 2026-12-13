// Paramètres de l'entreprise (partagés par tous les appareils) et apparence (propre à chaque appareil).
import { useEffect, useMemo } from 'react';
import { get, save, useMeta, useTable, type BaseRecord } from './db';

export type PaperWidth = 58 | 80;
export interface TicketSettings {
  paper: PaperWidth;
  showLogo: boolean;
  header: string;      // ligne libre sous le nom (ex. « Cuisine malgache »)
  footer: string;      // message de remerciement
  copies: number;      // nombre d'exemplaires imprimés
  showSeller: boolean; // nom du vendeur sur le ticket
  showQr?: boolean;    // code QR du numéro sur les commandes non payées (pour un lecteur 2D ; désactivé par défaut)
}

export interface Company extends BaseRecord {
  name: string;
  logo?: string;        // image en data URL (réduite à 256 px)
  address?: string;
  phone?: string;
  email?: string;
  nif?: string;
  stat?: string;
  currency: string;     // symbole affiché (Ar)
  brandColor: string;
  autoLockMinutes: number; // 0 = jamais
  ticket: TicketSettings;
  reportFooter?: string;
  /** WhatsApp du patron : reçoit le rapport du jour après la clôture de caisse (1.7.1). */
  bossWhatsapp?: string;
}

const SEED_TIME = '2000-01-01T00:00:00.000Z';
export const DEFAULT_TICKET: TicketSettings = { paper: 58, showLogo: true, header: '', footer: 'Misaotra tompoko ! Merci de votre visite.', copies: 1, showSeller: true, showQr: false };
export const DEFAULT_COMPANY: Company = {
  id: 'company', name: 'Mon restaurant', currency: 'Ar', brandColor: '#8E1B2B', autoLockMinutes: 15, ticket: DEFAULT_TICKET,
  createdAt: SEED_TIME, updatedAt: SEED_TIME,
};

export const BRAND_SWATCHES = [
  { name: 'Bordeaux', hex: '#8E1B2B' },
  { name: 'Latérite', hex: '#B5402A' },
  { name: 'Safran', hex: '#B87A0E' },
  { name: 'Ravinala', hex: '#17695A' },
  { name: 'Forêt', hex: '#2F6B2A' },
  { name: 'Océan', hex: '#1D5FA8' },
  { name: 'Indigo', hex: '#4B3FA6' },
  { name: 'Prune', hex: '#8A2E6B' },
  { name: 'Ardoise', hex: '#3C4A57' },
];

const withDefaults = (c?: Company): Company => ({ ...DEFAULT_COMPANY, ...(c ?? {}), ticket: { ...DEFAULT_TICKET, ...(c?.ticket ?? {}) } });
export function company(): Company { return withDefaults(get<Company>('settings', 'company')); }
/** Paramètres de l'entreprise ; le même objet tant que rien ne change (évite les rafraîchissements en boucle). */
export function useCompany(): Company {
  const rows = useTable<Company>('settings');
  const raw = rows.find((r) => r.id === 'company');
  return useMemo(() => withDefaults(raw), [raw]);
}
export async function saveCompany(patch: Partial<Company>) {
  await save('settings', { id: 'company', ...patch }, { force: true });
}

export type ThemeMode = 'auto' | 'light' | 'dark';

export function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
export function luminance(hex: string) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function mix(hex: string, other: string, amount: number) {
  const a = hexToRgb(hex), b = hexToRgb(other);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, '0')).join('');
}
export const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

/** Applique le thème (clair / sombre / automatique) et la couleur principale à toute l'interface. */
export function useApplyAppearance() {
  const c = useCompany();
  const theme = useMeta<ThemeMode>('theme', 'auto');
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'auto' && mq.matches);
      const root = document.documentElement;
      root.dataset.theme = dark ? 'dark' : 'light';
      // RESTO-1 garde toujours son bordeaux (celui de l'écran d'entrée), quelle que soit l'ancienne couleur enregistrée.
      const brand = DEFAULT_COMPANY.brandColor;
      // En thème sombre, la couleur est éclaircie pour rester lisible sur fond foncé.
      const accent = dark ? mix(brand, '#ffffff', 0.35) : brand;
      root.style.setProperty('--brand', accent);
      root.style.setProperty('--brand-ink', contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : '#14110f');
      root.style.setProperty('--brand-soft', dark ? mix(brand, '#171012', 0.72) : mix(brand, '#ffffff', 0.88));
      // Fond de la navigation et de l'écran de connexion : la couleur du restaurant, assombrie.
      const deep = dark ? mix(brand, '#0d0a0b', 0.55) : mix(brand, '#000000', 0.22);
      root.style.setProperty('--brand-deep', deep);
      // Menu latéral et barre du haut (comme TSENA-1) : un ton riche de la couleur du restaurant.
      root.style.setProperty('--nav-bg', mix(brand, '#000000', dark ? 0.5 : 0.34));
      root.style.setProperty('--nav-bg-2', dark ? mix(brand, '#000000', 0.2) : brand);
      root.style.setProperty('--nav-glow', mix(brand, '#ffffff', 0.35));
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', deep);
    };
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, [theme]);
  useEffect(() => { document.title = c.name ? `${c.name} · RESTO-1` : 'RESTO-1'; }, [c.name]);
}

/** Réduit une image (logo) à 256 px maximum et la renvoie en data URL PNG. */
export async function shrinkImage(file: File, max = 256): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Ce fichier n'est pas une image lisible."));
      i.src = url;
    });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * k));
    canvas.height = Math.max(1, Math.round(img.height * k));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
