// Rapports financiers d'une période (jour, semaine, mois, année) : ventes, recettes, charges imputées,
// bénéfice, trésorerie de la caisse, versements, détail par menu / type / vendeur / catégorie, et séries pour les graphiques.
import { closedGaps, PROFIT_LABELS, sumGaps, type Closing, type Contribution, type Payout } from './cash';
import { amountOnly, imputedShareText, makeImputer, totals, type Expense } from './expenses';
import { addDays, daysIncl, rangeOf, type Range } from './period';
import { cashedIn, recap, type Sale } from './sales';

/**
 * Base du chiffre d'affaires : « cashed » = seulement l'argent encaissé (compté au jour de la commande, même réglé plus tard),
 * « ordered » = toutes les commandes (payées ou non). Choix de la propriétaire.
 */
export const REVENUE_BASIS: 'cashed' | 'ordered' = 'cashed';

export interface ReportData { sales: Sale[]; expenses: Expense[]; payouts: Payout[]; closings: Closing[]; contributions?: Contribution[] }
export interface Bucket { key: string; label: string; from: string; to: string; sales: number; charges: number; income: number; gaps: number; profit: number }

const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const JOURS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];

/** Découpage pour les graphiques : par jour jusqu'à un mois, par mois pour une année. */
export function buckets(r: Range): Omit<Bucket, 'sales' | 'charges' | 'income' | 'gaps' | 'profit'>[] {
  const n = daysIncl(r.from, r.to);
  if (n > 31) {
    // Par mois (année, ou période libre de plus d'un mois : chaque mois est limité à la période choisie).
    const out = [];
    const multiYear = r.from.slice(0, 4) !== r.to.slice(0, 4);
    for (let d = r.from.slice(0, 8) + '01'; d <= r.to; ) {
      const mr = rangeOf('month', d), m = Number(d.slice(5, 7));
      out.push({ key: d.slice(0, 7), label: MOIS[m - 1] + (multiYear ? ' ' + d.slice(2, 4) : ''), from: mr.from < r.from ? r.from : mr.from, to: mr.to > r.to ? r.to : mr.to });
      d = addDays(mr.to, 1);
    }
    return out;
  }
  return Array.from({ length: n }, (_, i) => {
    const d = addDays(r.from, i);
    return { key: d, label: n <= 7 ? `${JOURS[i % 7]} ${Number(d.slice(8))}` : String(Number(d.slice(8))), from: d, to: d };
  });
}

export function buildReport(r: Range, d: ReportData) {
  const inR = <T extends { date: string }>(l: T[]) => l.filter((x) => x.date >= r.from && x.date <= r.to);
  const sales = inR(d.sales);
  const rc = recap(sales);
  const cashed = cashedIn(d.sales, r.from, r.to);
  /** Chiffre d'affaires retenu (voir REVENUE_BASIS). */
  const revenue = REVENUE_BASIS === 'cashed' ? cashed.total : rc.total;
  const imp = makeImputer(d.sales);
  const t = totals(d.expenses, r, imp);
  const payouts = inR(d.payouts).reduce((s, p) => s + p.amount, 0);
  /** Apports du propriétaire : mouvement de trésorerie (ni recette ni charge, le résultat ne change pas). */
  const contributions = inR(d.contributions ?? []).reduce((s, p) => s + p.amount, 0);
  // Charges imputées par catégorie (part de la période, prorata des jours pour la semaine et le mois).
  const cat = new Map<string, number>();
  for (const e of d.expenses) {
    if (e.flow !== 'expense') continue;
    const v = imp.amount(e, r);
    if (v) cat.set(e.categoryName, (cat.get(e.categoryName) ?? 0) + v);
  }
  // Charges de la semaine ou du mois vues sur une période plus courte (ex. un jour) : part explicite.
  // « Henakisoa 40 kg (semaine) : 1/7 = 102 857 Ar ».
  const periodShares = d.expenses.filter((e) => e.flow === 'expense' && e.imputation !== 'day').map((e) => {
    const text = imputedShareText(e, r, imp);
    return text ? { id: e.id, label: `${e.cancelOf ? 'Annulation : ' : ''}${e.description || e.categoryName} ${amountOnly(e) ? '' : `${String(e.qty).replace('.', ',')} ${e.unit}`} (${e.imputation === 'week' ? 'semaine' : 'mois'})`.replace(/\s+/g, ' ').trim(), total: e.total, text, amount: imp.amount(e, r) } : null;
  }).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.amount - a.amount);
  const chargesByCategory = [...cat.entries()].map(([name, total]) => ({ name, total })).filter((x) => x.total !== 0).sort((a, b) => b.total - a.total);
  const gapDays = closedGaps(r, d), gaps = sumGaps(gapDays);
  const series: Bucket[] = buckets(r).map((b) => {
    const sales = REVENUE_BASIS === 'cashed' ? cashedIn(d.sales, b.from, b.to).total : recap(d.sales.filter((s) => s.date >= b.from && s.date <= b.to)).total;
    const charges = d.expenses.filter((e) => e.flow === 'expense').reduce((a, e) => a + imp.amount(e, { from: b.from, to: b.to }), 0);
    const income = d.expenses.filter((e) => e.flow === 'income' && e.date >= b.from && e.date <= b.to).reduce((a, e) => a + e.total, 0);
    const g = sumGaps(gapDays, b);
    return { ...b, sales, charges, income, gaps: g, profit: sales + income - charges + g };
  });
  const result = revenue + t.income - t.imputed;
  return {
    range: r, recap: rc, expenses: t, periodShares, payouts, contributions, netToOwner: payouts - contributions, chargesByCategory, series,
    /** Ventes commandées (jour de la commande), encaissé (jour du paiement), reste à encaisser (commandes de la période non réglées). */
    ordered: rc.total, cashed: cashed.total, cashedCount: cashed.count, toCollect: rc.unpaidTotal, toCollectCount: rc.unpaidCount, revenue,
    /** result = bénéfice selon ventes saisies ; gaps = écarts signés des jours clôturés ; realResult = bénéfice réel (1.8.8). */
    result, gaps, realResult: result + gaps, closedDays: gapDays.size,
    cashFlow: cashed.total + t.incomeCash - t.byCash - payouts + contributions,
    days: daysIncl(r.from, r.to),
  };
}
export type Report = ReturnType<typeof buildReport>;

/** Le CSV du rapport : une section par tableau, lisible dans Excel. */
export function reportRows(rep: Report, label: string): (string | number)[][] {
  const rows: (string | number)[][] = [['Rapport RESTO-1', label], ['Du', rep.range.from, 'au', rep.range.to], []];
  rows.push(['Résumé', 'Montant (Ar)']);
  rows.push([REVENUE_BASIS === 'cashed' ? 'Chiffre d’affaires (encaissé)' : 'Chiffre d’affaires (commandes)', rep.revenue], ['Ventes commandées', rep.ordered], ['Encaissé', rep.cashed], ['Reste à encaisser', rep.toCollect], ['Nombre de ventes', rep.recap.count], ['Montant moyen par vente', rep.recap.average], ['Ventes annulées', rep.recap.cancelledTotal]);
  rows.push(['Recettes diverses', rep.expenses.income], ['Charges imputées à la période', rep.expenses.imputed], [PROFIT_LABELS.entered, rep.result], [PROFIT_LABELS.gaps, rep.gaps], [PROFIT_LABELS.real, rep.realResult], ['Jours clôturés', rep.closedDays]);
  rows.push(['Dépenses payées par la caisse', rep.expenses.byCash], ['Dépenses payées par l’Administrateur', rep.expenses.byAdmin], ['Dépenses payées par le propriétaire', rep.expenses.byOwner], ['Versements au propriétaire', rep.payouts], ['Apports du propriétaire', rep.contributions], ['Net reçu par le propriétaire (versements − apports)', rep.netToOwner], []);
  rows.push(['Charges par catégorie', 'Montant imputé (Ar)'], ...rep.chargesByCategory.map((c) => [c.name, c.total]), []);
  if (rep.periodShares.length) rows.push(['Charges de la semaine ou du mois : part de la période', 'Total de l’achat (Ar)', 'Part', 'Montant (Ar)'], ...rep.periodShares.map((x) => [x.label, x.total, x.text, x.amount]), []);
  rows.push(['Ventes par menu', 'Type', 'Quantité', 'Montant (Ar)'], ...rep.recap.byItem.map((i) => [i.name, i.typeName, i.qty, i.total]), []);
  rows.push(['Ventes par vendeur', 'Ventes', 'Montant (Ar)'], ...rep.recap.bySeller.map((s) => [s.name, s.count, s.total]), []);
  rows.push(['Période', REVENUE_BASIS === 'cashed' ? 'Encaissé (Ar)' : 'Ventes (Ar)', 'Recettes diverses (Ar)', 'Charges imputées (Ar)', 'Écarts de caisse (Ar)', 'Bénéfice réel (Ar)'], ...rep.series.map((b) => [b.key, b.sales, b.income, b.charges, b.gaps, b.profit]));
  return rows;
}
