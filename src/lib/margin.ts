// Résultat par menu (marge par plat) pour une période.
//  - Ventes d'un plat : montant encaissé (comme le chiffre d'affaires des Rapports).
//  - Achat lié à un plat : déduit des ventes de ce plat seulement.
//  - Achat lié à un type de menu : réparti entre les plats de ce type, au prorata de leurs ventes sur la période.
//  - Achat « Général » : réparti entre tous les plats, au prorata de leurs ventes sur la période de son imputation
//    (le jour, la semaine du lundi au dimanche ou le mois de l'achat, dans la limite de la période affichée).
//  - Sans vente pour le plat, le type ou la période : la charge va dans « Charges non réparties » (jamais perdue).
// Seule la part de la charge qui revient à la période compte (même règle que les Rapports), d'où :
//   total des marges + recettes diverses − charges non réparties = bénéfice selon ventes saisies ;
//   + écarts de caisse (non répartis : aucun plat ne peut les porter) = bénéfice réel des Rapports (1.8.8).
// Les versements et apports du propriétaire ne sont jamais des charges : ils n'apparaissent pas ici.
import { imputationPeriod, imputedShareText, makeImputer, prorata, type Expense, type Imputation } from './expenses';
export { prorata };
import type { Range } from './period';
import { PROFIT_LABELS } from './cash';
import { buildReport, type ReportData } from './reports';
import { cashedIn, type Sale } from './sales';

export type DestLevel = 'items' | 'item' | 'type' | 'general';
/** Niveau de destination d'un achat (les achats d'avant 1.7.0 gardent leur type, ou passent en Général). */
export const destLevel = (e: Pick<Expense, 'destItem' | 'destination' | 'destItems'>): DestLevel => (e.destItems && e.destItems.length > 1 ? 'items' : e.destItem ? 'item' : e.destination ? 'type' : 'general');
export const destLabel = (e: Pick<Expense, 'destItem' | 'destItemName' | 'destination' | 'destinationName' | 'destItems' | 'destItemNames' | 'destGroup'>) =>
  e.destItems && e.destItems.length > 1 ? `Plats : ${e.destGroup ? e.destGroup + ' (' : ''}${(e.destItemNames ?? []).join(', ')}${e.destGroup ? ')' : ''}`
    : e.destItem ? `Plat : ${e.destItemName ?? '—'}` : e.destination ? `Type : ${e.destinationName ?? '—'}` : 'Général';

export interface MarginPart {
  expenseId: string; date: string; time: string; categoryName: string; description: string; imputation: Imputation;
  level: DestLevel; destName: string; total: number; imputed: number; share: number; qty: number; unit: string;
  /** Part de la période pour une charge de la semaine ou du mois : « 1/7 = 102 857 Ar ». */
  periodShare: string | null;
  /** Explication de la part : « 60 % des ventes des plats VARY SY LAOKA du 07/12 au 13/12 ». */
  basis: string;
}
export interface MarginSale { saleId: string; number: string; date: string; qty: number; amount: number }
export interface MarginRow {
  itemId: string; name: string; typeId: string; typeName: string; qty: number; sales: number;
  direct: number; shared: number; margin: number; pct: number | null;
  directParts: MarginPart[]; sharedParts: MarginPart[]; tickets: MarginSale[];
}
export interface MarginType { typeId: string; typeName: string; qty: number; sales: number; direct: number; shared: number; margin: number; pct: number | null; rows: MarginRow[] }
export interface MenuMargin {
  range: Range; rows: MarginRow[]; types: MarginType[];
  total: { qty: number; sales: number; direct: number; shared: number; margin: number; pct: number | null };
  income: number; incomeList: Expense[]; unallocated: number; unallocParts: MarginPart[];
  /** Différence éventuelle entre le total des lignes de tickets et le total encaissé (normalement 0). */
  salesAdjust: number;
  /** Bénéfice selon ventes saisies, puis écarts de caisse des jours clôturés (non répartis entre les plats). */
  entered: number; gaps: number; closedDays: number;
  /** Total final (= bénéfice réel) et bénéfice des Rapports, pour le contrôle automatique. */
  result: number; reportResult: number; ok: boolean;
  /** Une semaine ou un mois concerné n'est pas terminé : les parts peuvent encore changer. */
  provisional: boolean;
}

const fr = (d: string) => d.split('-').reverse().join('/');
const pctOf = (m: number, s: number) => (s > 0 ? Math.round((m / s) * 1000) / 10 : null);
const rangeText = (r: Range) => (r.from === r.to ? `du ${fr(r.from)}` : `du ${fr(r.from)} au ${fr(r.to)}`);

/** Période qui correspond à l'imputation d'une charge, limitée à la période affichée. */
function imputationWindow(e: Pick<Expense, 'date' | 'imputation'>, r: Range): Range {
  const w = imputationPeriod(e);
  return { from: w.from > r.from ? w.from : r.from, to: w.to < r.to ? w.to : r.to };
}

export function menuMargin(r: Range, d: ReportData): MenuMargin {
  const cashed = cashedIn(d.sales, r.from, r.to).list;
  // Ventes encaissées par plat et par jour (les poids de répartition se calculent sur un morceau de la période).
  const rows = new Map<string, MarginRow>();
  const byDay = new Map<string, Map<string, number>>();
  let linesTotal = 0;
  for (const s of cashed as Sale[]) {
    const day = byDay.get(s.date) ?? new Map<string, number>(); byDay.set(s.date, day);
    for (const l of s.lines) {
      const k = l.itemId || 'nom:' + l.name;
      const row = rows.get(k) ?? { itemId: k, name: l.name, typeId: l.typeId, typeName: l.typeName, qty: 0, sales: 0, direct: 0, shared: 0, margin: 0, pct: null, directParts: [], sharedParts: [], tickets: [] };
      row.qty += l.qty; row.sales += l.total; rows.set(k, row);
      const t = row.tickets.find((x) => x.saleId === s.id);
      if (t) { t.qty += l.qty; t.amount += l.total; } else row.tickets.push({ saleId: s.id, number: s.number, date: s.date, qty: l.qty, amount: l.total });
      day.set(k, (day.get(k) ?? 0) + l.total); linesTotal += l.total;
    }
  }
  const cache = new Map<string, [string, number][]>();
  const salesIn = (w: Range, keep: (row: MarginRow) => boolean, key: string): [string, number][] => {
    const ck = `${w.from}|${w.to}|${key}`;
    if (cache.has(ck)) return cache.get(ck)!;
    const m = new Map<string, number>();
    for (const [day, items] of byDay) if (day >= w.from && day <= w.to) for (const [k, v] of items) if (keep(rows.get(k)!)) m.set(k, (m.get(k) ?? 0) + v);
    const out = [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => a[0].localeCompare(b[0]));
    cache.set(ck, out);
    return out;
  };

  const imp = makeImputer(d.sales);
  const unallocParts: MarginPart[] = [];
  let unallocated = 0, provisional = false;
  for (const e of d.expenses) {
    if (e.flow !== 'expense') continue;
    const det = imp.detail(e, r);
    const v = det.amount;
    if (det.provisional && (v || det.noSales)) provisional = true;
    if (!v) continue;
    const level = destLevel(e);
    const base = { expenseId: e.cancelOf ?? e.id, date: e.date, time: e.time, categoryName: e.categoryName + (e.cancelOf ? ' (annulation)' : ''), description: e.description, imputation: e.imputation, level, total: e.total, imputed: v, qty: e.qty, unit: e.unit, periodShare: imputedShareText(e, r, imp) };
    const toUnalloc = (destName: string, basis: string) => { unallocated += v; unallocParts.push({ ...base, destName, share: v, basis }); };
    if (level === 'item') {
      const row = rows.get(e.destItem!);
      const name = e.destItemName ?? 'plat';
      if (row && row.sales > 0) { row.direct += v; row.directParts.push({ ...base, destName: name, share: v, basis: `Achat pour ce plat : ${v === e.total ? 'montant entier' : 'part qui revient à la période'}` }); }
      else toUnalloc(`Plat : ${name}`, `Aucune vente de « ${name} » ${rangeText(r)}`);
      continue;
    }
    const w = imputationWindow(e, r);
    const set = level === 'items' ? new Set(e.destItems) : null;
    const weights = salesIn(w, (row) => (set ? set.has(row.itemId) : level === 'general' || row.typeId === e.destination), set ? 'g:' + [...set].sort().join(',') : level === 'type' ? 't:' + e.destination : 'all');
    const groupTxt = `${e.destGroup ? '« ' + e.destGroup + ' » : ' : ''}${(e.destItemNames ?? []).join(', ')}`;
    const destName = level === 'items' ? `Plats : ${groupTxt}` : level === 'type' ? `Type : ${e.destinationName ?? '—'}` : 'Général';
    if (!weights.length) { toUnalloc(destName, level === 'items' ? `Aucune vente des plats choisis (${groupTxt}) ${rangeText(w)}` : level === 'type' ? `Aucune vente des plats « ${e.destinationName ?? '—'} » ${rangeText(r)}` : `Aucune vente ${rangeText(w)}`); continue; }
    const tot = weights.reduce((s, [, x]) => s + x, 0);
    for (const [k, share] of prorata(v, weights)) {
      if (!share) continue;
      const row = rows.get(k)!;
      const sw = weights.find(([kk]) => kk === k)![1];
      row.shared += share;
      row.sharedParts.push({ ...base, destName, share, basis: `${Math.round((sw / tot) * 1000) / 10} % des ventes ${level === 'items' ? `des plats choisis (${groupTxt})` : level === 'type' ? `des plats « ${e.destinationName ?? '—'} »` : 'de tous les plats'} ${rangeText(w)} (${sw} sur ${tot})` });
    }
  }

  const list = [...rows.values()];
  for (const x of list) { x.margin = x.sales - x.direct - x.shared; x.pct = pctOf(x.margin, x.sales); x.tickets.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number)); }
  const typeMap = new Map<string, MarginType>();
  for (const x of list) {
    const k = x.typeId || x.typeName;
    const t = typeMap.get(k) ?? { typeId: k, typeName: x.typeName, qty: 0, sales: 0, direct: 0, shared: 0, margin: 0, pct: null, rows: [] };
    t.qty += x.qty; t.sales += x.sales; t.direct += x.direct; t.shared += x.shared; t.margin += x.margin; t.rows.push(x); typeMap.set(k, t);
  }
  const types = [...typeMap.values()].sort((a, b) => b.sales - a.sales);
  for (const t of types) { t.pct = pctOf(t.margin, t.sales); t.rows.sort((a, b) => b.sales - a.sales); }
  const sum = (f: (x: MarginRow) => number) => list.reduce((s, x) => s + f(x), 0);
  const total = { qty: sum((x) => x.qty), sales: sum((x) => x.sales), direct: sum((x) => x.direct), shared: sum((x) => x.shared), margin: sum((x) => x.margin), pct: null as number | null };
  total.pct = pctOf(total.margin, total.sales);
  const incomeList = d.expenses.filter((e) => e.flow === 'income' && e.date >= r.from && e.date <= r.to);
  const income = incomeList.reduce((s, e) => s + e.total, 0);
  const salesAdjust = cashed.reduce((s, x) => s + x.total, 0) - linesTotal;
  const rep = buildReport(r, d);
  const entered = total.margin + income - unallocated + salesAdjust;
  const result = entered + rep.gaps;
  const reportResult = rep.realResult;
  return { range: r, rows: list, types, total, income, incomeList, unallocated, unallocParts, salesAdjust, entered, gaps: rep.gaps, closedDays: rep.closedDays, result, reportResult, ok: result === reportResult, provisional };
}

/** Lignes du tableau pour le CSV / Excel. */
export function marginRows(m: MenuMargin, label: string): (string | number)[][] {
  const pct = (p: number | null) => (p == null ? '' : p);
  const out: (string | number)[][] = [['Résultat par menu', label], ['Du', m.range.from, 'au', m.range.to], [],
    ['Type', 'Plat', 'Quantité vendue', 'Ventes (Ar)', 'Achats directs (Ar)', 'Part des achats répartis (Ar)', 'Marge (Ar)', 'Marge (%)']];
  for (const t of m.types) {
    for (const x of t.rows) out.push([t.typeName, x.name, x.qty, x.sales, x.direct, x.shared, x.margin, pct(x.pct)]);
    out.push([t.typeName, `Sous-total ${t.typeName}`, t.qty, t.sales, t.direct, t.shared, t.margin, pct(t.pct)]);
  }
  out.push(['', 'Total des plats', m.total.qty, m.total.sales, m.total.direct, m.total.shared, m.total.margin, pct(m.total.pct)]);
  out.push(['', 'Recettes diverses (hors menu)', '', '', '', '', m.income, '']);
  out.push(['', 'Charges non réparties', '', '', '', '', -m.unallocated, '']);
  if (m.salesAdjust) out.push(['', 'Ajustement des ventes', '', '', '', '', m.salesAdjust, '']);
  for (const [l, v] of [[PROFIT_LABELS.entered, m.entered], [PROFIT_LABELS.unshared, m.gaps], [PROFIT_LABELS.real, m.result]] as const) out.push(['', l, '', '', '', '', v, '']);
  out.push(['', m.ok ? 'Contrôle : égal au bénéfice réel des Rapports' : `ÉCART avec le bénéfice réel des Rapports (${m.reportResult})`, '', '', '', '', m.result - m.reportResult, '']);
  if (m.unallocParts.length) {
    out.push([], ['Charges non réparties', 'Date', 'Catégorie', 'Description', 'Destination', 'Montant (Ar)', 'Raison']);
    for (const p of m.unallocParts) out.push(['', p.date, p.categoryName, p.description, p.destName, p.share, p.basis]);
  }
  return out;
}
