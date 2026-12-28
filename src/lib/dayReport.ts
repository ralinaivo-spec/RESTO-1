// Rapport du jour envoyé au patron après la clôture de caisse (comme le « Récapitulatif du soir » de TSENA-1).
// Les montants viennent des mêmes calculs que la Caisse du jour (daySummary) et les Rapports (buildReport).
// WhatsApp n'autorise pas l'envoi automatique : on ouvre WhatsApp avec le message déjà rédigé, il reste à appuyer sur Envoyer.
import { daySummary, FULL_VIEW, PROFIT_LABELS, type CashData, type CashView, type Closing } from './cash';
import { amountOnly, scopeExpenses, splitByAuthor, type Expense } from './expenses';
import { groupDigits } from './format';
import { buildReport, type ReportData } from './reports';
import { dayHours, hoursLines, type HoursData } from './dayHours';

const sp = (s: string) => s.replace(/[  ]/g, ' ');
const ar = (n: number, cur = 'Ar') => sp(`${groupDigits(n)} ${cur}`);
const sg = (n: number, cur = 'Ar') => (n > 0 ? '+' : '') + ar(n, cur);
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const fr = (d: string) => d.split('-').reverse().join('/');
const hm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Numéro WhatsApp au format international (chiffres seuls). Madagascar par défaut : 034 12 345 67 → 261341234567. */
export function waNumber(p?: string): string | null {
  let d = (p ?? '').replace(/[^\d+]/g, '');
  if (!d) return null;
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '261' + d.slice(1);
  else if (d.length === 9) d = '261' + d;
  d = d.replace(/\D/g, '');
  return d.length >= 11 && d.length <= 15 ? d : null;
}
export const fmtWa = (n: string) => (n.startsWith('261') && n.length === 12 ? `+261 ${n.slice(3, 5)} ${n.slice(5, 7)} ${n.slice(7, 10)} ${n.slice(10)}` : '+' + n);

export interface DayReportLine { label: string; value: string; bold?: boolean }
export interface DayReport {
  date: string; title: string; closed: boolean; closedBy?: string; closedAt?: string;
  sections: { title: string; lines: DayReportLine[] }[];
}
export interface DayReportOptions {
  /** Droits de la personne qui envoie (Gérante : seulement ses propres saisies). */
  view?: CashView;
  /** Saisie faite par l'administration (Administrateur, Super Administrateur) : jamais dans le rapport journalier. */
  isAdminEntry?: (e: Pick<Expense, 'byId' | 'byName'>) => boolean;
  /** Connexions, comptes et appareils pour la partie « Horaires » (1.8.6). */
  /** Envoi par une personne qui a accès aux Rapports (administration) : les 3 lignes du bénéfice (1.8.8). Jamais pour la Gérante. */
  profit?: boolean;
  hours?: Pick<HoursData, 'logins' | 'users' | 'devices'>;
}
const num = (n: number) => sp(groupDigits(n));
/** Ligne d'achat : libellé (catégorie) · quantité × prix. */
export const expenseLabel = (e: Expense, cur = 'Ar') => {
  const name = e.description?.trim() || e.categoryName;
  const cat = e.description?.trim() && e.description.trim() !== e.categoryName ? ` (${e.categoryName})` : '';
  if (amountOnly(e)) return `${name}${cat}`; // charge du mois : montant seul (1.8.7)
  const q = `${String(e.qty).replace('.', ',')}${e.unit ? ' ' + e.unit : ''} × ${ar(e.unitPrice, cur)}`;
  return `${name}${cat} · ${q}`;
};

/**
 * Rapport journalier (1.8.2) envoyé par la Gérante après la clôture : ventes (tickets, plats vendus, 10 plats),
 * ses propres achats et dépenses en détail, et l'argent remis à l'Administrateur. Pas de bénéfice dans l'envoi de la Gérante.
 * 1.8.8 : envoyé par l'administration, il se termine par le bénéfice selon ventes saisies, l'écart de caisse et le bénéfice réel.
 * 1.8.6 : la caisse montre toujours, même sans écart, les ventes encaissées, le solde théorique, l'argent compté, l'écart signé
 * (excédent ou manque) et la remarque ; plus une partie « Horaires » (ouverture, première et dernière vente, clôture).
 */
export function buildDayReport(date: string, d: ReportData & CashData, companyName: string, cur = 'Ar', o: DayReportOptions = {}): DayReport {
  const s = daySummary(date, d);
  const v = o.view ?? FULL_VIEW;
  const rep = buildReport({ from: date, to: date }, d);
  const cl = d.closings.find((x: Closing) => x.date === date);
  const closed = cl?.status === 'closed';
  const day = JOURS[new Date(date + 'T12:00:00').getDay()];
  const items = rep.recap.byItem;
  const qty = items.reduce((t, i) => t + i.qty, 0);
  const top = items.slice(0, 10);
  // Seulement les mouvements de la Gérante (et de l'équipe), jamais ceux de l'administration ; la Gérante ne voit que les siens.
  const mine = splitByAuthor(scopeExpenses(d.expenses, v).filter((e) => e.date === date), o.isAdminEntry ?? (() => false)).staff
    .sort((a, b) => (a.at ?? a.time).localeCompare(b.at ?? b.time));
  const out = mine.filter((e) => e.flow === 'expense'), inc = mine.filter((e) => e.flow === 'income');
  const total = (l: Expense[]) => l.reduce((t, e) => t + e.total, 0);
  const gap = s.counted != null ? s.gap ?? 0 : 0;
  const sections: DayReport['sections'] = [
    { title: 'Ventes', lines: [
      { label: 'Ventes commandées', value: ar(rep.ordered, cur) },
      { label: 'Encaissé', value: ar(rep.cashed, cur) },
      { label: `Reste à encaisser (${rep.toCollectCount} ticket${rep.toCollectCount > 1 ? 's' : ''} non payé${rep.toCollectCount > 1 ? 's' : ''})`, value: ar(rep.toCollect, cur) },
      { label: 'Nombre de tickets (clients)', value: num(rep.recap.count) },
      { label: 'Nombre de plats et boissons vendus', value: num(qty) },
      { label: 'Montant moyen par ticket', value: ar(rep.recap.average, cur) },
    ] },
    { title: `${top.length > 1 ? `Les ${top.length} plats` : 'Plat'} les plus vendus`, lines: top.length ? top.map((i, k) => ({ label: `${k + 1}. ${num(i.qty)} × ${i.name}`, value: ar(i.total, cur) })) : [{ label: 'Aucune vente', value: '—' }] },
    { title: 'Achats et dépenses de la Gérante', lines: [
      ...out.map((e) => ({ label: `${expenseLabel(e, cur)}${e.paidBy !== 'cash' ? ` · ${e.paidBy === 'owner' ? 'payé par le propriétaire' : 'payé par l’Administrateur'}` : ''}`, value: ar(e.total, cur) })),
      { label: out.length ? `Total (${out.length} achat${out.length > 1 ? 's' : ''})` : 'Aucun achat saisi', value: ar(total(out), cur), bold: true },
    ] },
    ...(inc.length ? [{ title: 'Recettes diverses de la Gérante', lines: [
      ...inc.map((e) => ({ label: expenseLabel(e, cur), value: sg(e.total, cur) })),
      { label: 'Total', value: sg(total(inc), cur), bold: true },
    ] }] : []),
    { title: 'Caisse', lines: [
      { label: 'Ventes encaissées', value: ar(s.sales, cur) },
      { label: 'Solde théorique', value: ar(s.theoretical, cur) },
      { label: 'Argent compté (remis à l’Administrateur)', value: s.counted != null ? ar(s.counted, cur) : 'pas encore compté', bold: true },
      { label: 'Écart', value: s.counted != null ? gapText(gap, cur) : '—', bold: s.counted != null && gap !== 0 },
      { label: 'Remarque', value: cl?.note?.trim() || (s.counted != null ? 'aucune' : '—') },
    ] },
    ...(o.profit ? [{ title: 'Bénéfice du jour (provisoire)', lines: [
      { label: PROFIT_LABELS.entered, value: ar(rep.result, cur) },
      { label: PROFIT_LABELS.gaps, value: rep.closedDays ? sg(rep.gaps, cur) : 'caisse pas encore clôturée' },
      { label: PROFIT_LABELS.real, value: ar(rep.realResult, cur), bold: true },
    ] }] : []),
    { title: 'Horaires', lines: hoursLines(dayHours(date, { ...d, ...(o.hours ?? {}) }), date).map((l) => ({ label: l.label, value: l.value })) },
  ];
  return { date, title: `${companyName} · Rapport du ${day} ${fr(date)}`, closed, closedBy: cl?.closedByName, closedAt: cl?.closedAt, sections };
}

/** Écart signé avec son sens : « 0 Ar (aucun écart) », « +2 000 Ar (excédent) », « -1 500 Ar (manque) ». */
export const gapText = (gap: number, cur = 'Ar') => `${sg(gap, cur)} (${gap === 0 ? 'aucun écart' : gap > 0 ? 'excédent' : 'manque'})`;

/** Message WhatsApp : court, lisible sur téléphone (gras avec *…*). */
export function dayReportText(r: DayReport, _cur = 'Ar'): string {
  const out: string[] = [`*${r.title}*`];
  for (const sec of r.sections) {
    out.push('', `*${sec.title}*`);
    for (const l of sec.lines) out.push(l.bold ? `*${l.label} : ${l.value}*` : `${l.label} : ${l.value}`);
  }
  out.push('', r.closed && r.closedBy && r.closedAt ? `Caisse clôturée par ${r.closedBy} à ${hm(r.closedAt)}${r.closedAt.slice(0, 10) !== r.date ? ` le ${fr(new Date(r.closedAt).toISOString().slice(0, 10))}` : ''}.` : 'Caisse pas encore clôturée.');
  return out.join('\n');
}

export const waLink = (num: string, text: string, app: boolean) =>
  app ? `whatsapp://send?phone=${num}&text=${encodeURIComponent(text)}` : `https://wa.me/${num}?text=${encodeURIComponent(text)}`;

// ---------- PDF A4 (texte, sans bibliothèque) pour « Partager » ----------
// Helvetica, encodage WinAnsi (accents français). Largeurs Helvetica pour aligner les montants à droite.
const W: Record<string, number> = { ' ': 278, '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556, '+': 584, '-': 333, 'A': 667, 'r': 333, '(': 333, ')': 333, '—': 1000 };
const widthOf = (s: string, size: number, bold = false) => [...s].reduce((t, ch) => t + (W[ch] ?? 556) * (bold ? 1.05 : 1), 0) * size / 1000;
const WIN: Record<string, number> = { '€': 0x80, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '—': 0x97, '–': 0x96, '…': 0x85, 'œ': 0x9c, 'Œ': 0x8c };
function pdfStr(s: string) {
  let o = '';
  for (const ch of sp(s).replace(/−/g, '-').replace(/×/g, 'x')) {
    const c = WIN[ch] ?? ch.charCodeAt(0);
    if (c > 255) { o += '?'; continue; }
    if (ch === '(' || ch === ')' || ch === '\\') o += '\\' + ch;
    else if (c < 32 || c > 126) o += '\\' + c.toString(8).padStart(3, '0');
    else o += ch;
  }
  return `(${o})`;
}
export function dayReportPdf(r: DayReport, cur = 'Ar'): Uint8Array {
  const ops: string[] = [];
  let y = 800;
  const L = 56, R = 539;
  const text = (x: number, s: string, size: number, bold = false) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td ${pdfStr(s)} Tj ET`);
  const right = (s: string, size: number, bold = false) => text(R - widthOf(sp(s).replace(/−/g, '-'), size, bold), s, size, bold);
  const rule = (w = 0.6) => ops.push(`${w} w 0.56 0.11 0.17 RG ${L} ${y.toFixed(1)} m ${R} ${y.toFixed(1)} l S`);
  text(L, r.title, 15, true); y -= 18;
  text(L, r.closed && r.closedBy && r.closedAt ? `Caisse clôturée par ${r.closedBy} à ${hm(r.closedAt)}` : 'Caisse pas encore clôturée', 10); y -= 10;
  rule(1.2); y -= 22;
  const n = r.sections.reduce((t, x) => t + x.lines.length, 0);
  const fs = n > 40 ? 9 : 10.5, step = n > 40 ? 12 : 15;
  for (const sec of r.sections) {
    text(L, sec.title, 12, true); y -= 16;
    for (const l of sec.lines) {
      const lab = l.label.length > 72 ? l.label.slice(0, 70) + '…' : l.label;
      const val = l.value.length > 60 ? l.value.slice(0, 58) + '…' : l.value;
      if (widthOf(lab, fs) + widthOf(val, fs) > R - L - 24) { text(L + 8, lab, fs, l.bold); y -= step - 2; right(val, fs, l.bold); }
      else { text(L + 8, lab, fs, l.bold); right(val, fs, l.bold); }
      y -= step;
      if (y < 60) break;
    }
    y -= 8;
  }
  rule(); y -= 20;
  text(L, `RESTO-1 · imprimé le ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`, 8);
  const stream = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${latin1(stream).length} >>\nstream\n${stream}\nendstream`,
  ];
  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(latin1(body).length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = latin1(body).length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return latin1(body);
}
function latin1(s: string) { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff; return a; }
