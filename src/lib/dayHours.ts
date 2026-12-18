// Horaires d'une journée de caisse (1.8.6) : ouverture de la caisse, première et dernière vente, clôture, avec les noms.
// Tout est recalculé à partir des données déjà enregistrées (connexions, ventes, encaissements, achats payés par la caisse,
// apports, monnaie du matin, clôture) : les anciens jours ont aussi leurs horaires, sans rien modifier.
import type { Closing, Contribution, Payout } from './cash';
import type { Expense } from './expenses';
import type { Sale } from './sales';

export interface LoginLite { at: string; ok: boolean; userId?: string; username?: string; device?: string }
export interface UserLite { id: string; fullName: string; username?: string }
export interface HoursData {
  sales: Sale[]; expenses: Expense[]; closings: Closing[];
  payouts?: Payout[]; contributions?: Contribution[];
  logins?: LoginLite[]; users?: UserLite[];
  /** Appareils du restaurant déclarés (lettre de ticket) en plus de ceux qui ont déjà enregistré une vente. */
  devices?: { id: string; code?: string }[];
}
export interface HourEvent { at: string; by?: string; what: string }
export interface DayHours { opening?: HourEvent; firstSale?: HourEvent; lastSale?: HourEvent; closing?: HourEvent }

const pad = (n: number) => String(n).padStart(2, '0');
/** Jour local (AAAA-MM-JJ) d'une date-heure. */
export const localDay = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const hhmm = (iso: string) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Appareils du restaurant : ceux qui ont déjà enregistré ou encaissé une vente, et ceux qui ont une lettre de ticket. */
export function restaurantDevices(d: Pick<HoursData, 'sales' | 'devices'>): Set<string> {
  const s = new Set<string>();
  for (const x of d.sales) { if (x.device) s.add(x.device); if (x.paidDevice) s.add(x.paidDevice); }
  for (const x of d.devices ?? []) if (x.code) s.add(x.id);
  return s;
}

/**
 * Horaires du jour de caisse `date`.
 *  - Ouverture : la première connexion réussie sur un appareil du restaurant, ou la première opération de caisse du jour
 *    (commande, vente, encaissement, achat payé par la caisse, apport, versement pris dans la caisse, monnaie du matin),
 *    la plus tôt des deux. Une connexion faite avant la clôture tardive de la veille (après minuit) ne compte pas.
 *  - Première et dernière vente : commandes et ventes du jour (non annulées), à l'heure où elles ont été prises.
 *  - Clôture : la clôture en vigueur (la dernière si la caisse a été rouverte puis clôturée de nouveau).
 */
export function dayHours(date: string, d: HoursData): DayHours {
  const nameOf = (id?: string, username?: string) => {
    const u = (d.users ?? []).find((x) => (id && x.id === id) || (!!username && x.username === username));
    return u?.fullName ?? username;
  };
  const prev = d.closings.find((c) => c.status === 'closed' && c.closedAt && localDay(c.closedAt) === date && c.date < date);
  const after = prev?.closedAt ?? '';
  const sameDay = (iso?: string) => !!iso && localDay(iso) === date;
  const cands: HourEvent[] = [];
  const devs = restaurantDevices(d);
  for (const l of d.logins ?? []) {
    if (!l.ok || !sameDay(l.at) || !l.device || !devs.has(l.device) || l.at <= after) continue;
    cands.push({ at: l.at, by: nameOf(l.userId, l.username), what: 'connexion' });
  }
  const cancelled = new Set(d.sales.filter((s) => s.kind === 'cancel' && s.cancelOf).map((s) => s.cancelOf));
  const sales = d.sales.filter((s) => s.kind === 'sale' && s.date === date && !cancelled.has(s.id)).sort((a, b) => a.at.localeCompare(b.at));
  for (const s of d.sales) {
    if (s.kind === 'sale' && s.date === date && sameDay(s.at)) cands.push({ at: s.at, by: s.sellerName, what: s.payState === 'unpaid' ? 'commande' : 'vente' });
    if (s.kind === 'sale' && s.paidAt && s.paidDate === date && sameDay(s.paidAt)) cands.push({ at: s.paidAt, by: s.paidByName, what: 'encaissement' });
  }
  for (const e of d.expenses) if (e.date === date && e.paidBy === 'cash' && sameDay(e.at)) cands.push({ at: e.at, by: e.byName, what: e.flow === 'income' ? 'recette' : 'achat' });
  for (const p of d.contributions ?? []) if (p.date === date && sameDay(p.at)) cands.push({ at: p.at, by: p.byName, what: 'apport' });
  for (const p of d.payouts ?? []) if (p.date === date && (p.from ?? 'cash') === 'cash' && sameDay(p.at)) cands.push({ at: p.at, by: p.byName, what: 'versement' });
  const cl = d.closings.find((c) => c.date === date);
  for (const h of cl?.history ?? []) if (h.action === 'opening' && sameDay(h.at)) cands.push({ at: h.at, by: h.byName, what: 'monnaie du matin' });
  cands.sort((a, b) => a.at.localeCompare(b.at));
  const ev = (s?: Sale): HourEvent | undefined => (s ? { at: s.at, by: s.sellerName, what: s.number } : undefined);
  return {
    opening: cands[0],
    firstSale: ev(sales[0]),
    lastSale: ev(sales[sales.length - 1]),
    closing: cl?.status === 'closed' && cl.closedAt ? { at: cl.closedAt, by: cl.closedByName, what: 'clôture' } : undefined,
  };
}

/** Lignes « Horaires » (rapport WhatsApp, PDF, Caisse du jour). */
export function hoursLines(h: DayHours, date: string): { key: keyof DayHours; label: string; value: string }[] {
  const t = (e: HourEvent) => `${hhmm(e.at)}${localDay(e.at) !== date ? ` le ${localDay(e.at).split('-').reverse().slice(0, 2).join('/')}` : ''}${e.by ? ` · ${e.by}` : ''}`;
  return [
    { key: 'opening', label: 'Ouverture de la caisse', value: h.opening ? `${t(h.opening)} (${h.opening.what})` : '—' },
    { key: 'firstSale', label: 'Première vente', value: h.firstSale ? `${t(h.firstSale)} (${h.firstSale.what})` : '—' },
    { key: 'lastSale', label: 'Dernière vente', value: h.lastSale ? `${t(h.lastSale)} (${h.lastSale.what})` : '—' },
    { key: 'closing', label: 'Clôture', value: h.closing ? t(h.closing) : 'pas encore clôturée' },
  ];
}
