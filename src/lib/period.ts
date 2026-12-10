// Périodes de gestion : jour, semaine (du lundi au dimanche), mois, année. Dates au format AAAA-MM-JJ,
// calculées sans fuseau horaire (pas de décalage possible autour de minuit).

const toUtc = (d: string) => { const [y, m, j] = d.split('-').map(Number); return Date.UTC(y, m - 1, j); };
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
const DAY = 86400000;

export const addDays = (d: string, n: number) => fromUtc(toUtc(d) + n * DAY);
/** Nombre de jours de a à b, bornes comprises (0 si b < a). */
export const daysIncl = (a: string, b: string) => Math.max(0, Math.round((toUtc(b) - toUtc(a)) / DAY) + 1);
/** Jour de la semaine : 0 = lundi … 6 = dimanche. */
export const weekday = (d: string) => (new Date(toUtc(d)).getUTCDay() + 6) % 7;
export const mondayOf = (d: string) => addDays(d, -weekday(d));
export const daysInMonth = (d: string) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

export type PeriodKind = 'day' | 'week' | 'month' | 'year';
export interface Range { from: string; to: string }
export function rangeOf(kind: PeriodKind, d: string): Range {
  if (kind === 'day') return { from: d, to: d };
  if (kind === 'week') { const m = mondayOf(d); return { from: m, to: addDays(m, 6) }; }
  if (kind === 'month') return { from: d.slice(0, 8) + '01', to: d.slice(0, 8) + String(daysInMonth(d)).padStart(2, '0') };
  return { from: d.slice(0, 4) + '-01-01', to: d.slice(0, 4) + '-12-31' };
}
/** Période précédente ou suivante (pour les flèches ‹ ›). */
export function shift(kind: PeriodKind, d: string, n: -1 | 1): string {
  if (kind === 'day') return addDays(d, n);
  if (kind === 'week') return addDays(d, 7 * n);
  const [y, m] = d.split('-').map(Number);
  if (kind === 'month') { const t = new Date(Date.UTC(y, m - 1 + n, 1)); return fromUtc(t.getTime()); }
  return `${y + n}-01-01`;
}
/** Jours communs à deux intervalles. */
export const overlap = (a: Range, b: Range) => daysIncl(a.from > b.from ? a.from : b.from, a.to < b.to ? a.to : b.to);
export const inRange = (d: string, r: Range) => d >= r.from && d <= r.to;

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const fr = (d: string) => d.split('-').reverse().join('/');
export function periodLabel(kind: PeriodKind, d: string): string {
  const r = rangeOf(kind, d);
  if (kind === 'day') return fr(d);
  if (kind === 'week') return `semaine du lundi ${fr(r.from)} au dimanche ${fr(r.to)}`;
  if (kind === 'month') return `${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  return `année ${d.slice(0, 4)}`;
}
export const PERIODS: { value: PeriodKind; label: string }[] = [
  { value: 'day', label: 'Jour' }, { value: 'week', label: 'Semaine' }, { value: 'month', label: 'Mois' }, { value: 'year', label: 'Année' },
];
