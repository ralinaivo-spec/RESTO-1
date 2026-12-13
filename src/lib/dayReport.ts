// Rapport du jour envoyé au patron après la clôture de caisse (comme le « Récapitulatif du soir » de TSENA-1).
// Les montants viennent des mêmes calculs que la Caisse du jour (daySummary) et les Rapports (buildReport).
// WhatsApp n'autorise pas l'envoi automatique : on ouvre WhatsApp avec le message déjà rédigé, il reste à appuyer sur Envoyer.
import { cashLines, daySummary, FULL_VIEW, type CashData, type CashView, type Closing } from './cash';
import { groupDigits } from './format';
import { buildReport, type ReportData } from './reports';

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

export interface DayReportLine { label: string; value: string }
export interface DayReport {
  date: string; title: string; closed: boolean; closedBy?: string; closedAt?: string;
  sections: { title: string; lines: DayReportLine[] }[];
  /** Absent : l'expéditeur n'a pas le droit de voir le bénéfice (Vendeur, Serveur). */
  profit?: number;
}

/** Contenu du rapport d'un jour de caisse (même chiffres que la Caisse du jour et les Rapports). */
export function buildDayReport(date: string, d: ReportData & CashData, companyName: string, cur = 'Ar', o: { view?: CashView; profit?: boolean } = {}): DayReport {
  const s = daySummary(date, d);
  const v = o.view ?? FULL_VIEW;
  // Sans le droit de voir versements, apports et charges du mois : regroupés en « Entrées / Sorties administration ».
  const L = cashLines(date, d, v, s);
  const val = (k: string) => L.find((l) => l.kind === k)?.value ?? 0;
  const moves = [
    { label: 'Achats et dépenses payés par la caisse', value: sg(val('purchases') + val('charges'), cur) },
    { label: 'Recettes diverses', value: sg(val('income'), cur) },
    ...(v.contributions ? [{ label: 'Apports du propriétaire', value: sg(s.contributions, cur) }] : []),
    ...(v.payouts ? [{ label: 'Versements au propriétaire', value: sg(-s.payouts, cur) }] : []),
    ...(val('adminIn') ? [{ label: 'Entrées administration', value: sg(val('adminIn'), cur) }] : []),
    ...(val('adminOut') ? [{ label: 'Sorties administration', value: sg(val('adminOut'), cur) }] : []),
  ];
  const rep = buildReport({ from: date, to: date }, d);
  const cl = d.closings.find((x: Closing) => x.date === date);
  const closed = cl?.status === 'closed';
  const day = JOURS[new Date(date + 'T12:00:00').getDay()];
  const top = rep.recap.byItem.slice(0, 3);
  const sections: DayReport['sections'] = [
    { title: 'Ventes', lines: [
      { label: 'Ventes commandées', value: ar(rep.ordered, cur) },
      { label: 'Encaissé', value: ar(rep.cashed, cur) },
      { label: `Reste à encaisser (${rep.toCollectCount} ticket${rep.toCollectCount > 1 ? 's' : ''} non payé${rep.toCollectCount > 1 ? 's' : ''})`, value: ar(rep.toCollect, cur) },
      { label: `Nombre de ventes`, value: String(rep.recap.count) },
      { label: 'Montant moyen par vente', value: ar(rep.recap.average, cur) },
    ] },
    { title: 'Plats les plus vendus', lines: top.length ? top.map((i, k) => ({ label: `${k + 1}. ${i.qty} × ${i.name}`, value: ar(i.total, cur) })) : [{ label: 'Aucune vente', value: '—' }] },
    { title: 'Mouvements de la caisse', lines: moves },
    { title: 'Caisse', lines: [
      { label: 'Solde théorique', value: ar(s.theoretical, cur) },
      { label: 'Argent compté', value: s.counted != null ? ar(s.counted, cur) : 'non compté' },
      { label: 'Écart', value: s.counted != null ? sg(s.gap ?? 0, cur) + (s.gap ? (s.gap > 0 ? ' (excédent)' : ' (manque)') : '') : '—' },
      ...(cl?.note ? [{ label: 'Remarque', value: cl.note }] : []),
    ] },
  ];
  return { date, title: `${companyName} · Rapport du ${day} ${fr(date)}`, closed, closedBy: cl?.closedByName, closedAt: cl?.closedAt, sections, ...(o.profit === false ? {} : { profit: rep.result }) };
}

/** Message WhatsApp : court, lisible sur téléphone (gras avec *…*). */
export function dayReportText(r: DayReport, cur = 'Ar'): string {
  const out: string[] = [`*${r.title}*`];
  for (const sec of r.sections) {
    out.push('', `*${sec.title}*`);
    for (const l of sec.lines) out.push(sec.title === 'Plats les plus vendus' ? `${l.label} : ${l.value}` : `${l.label} : ${l.value}`);
  }
  if (r.profit != null) out.push('', `*Bénéfice du jour (provisoire) : ${ar(r.profit, cur)}*`, '_Provisoire : la part des charges de la semaine et du mois change jusqu’à la fin de la période._');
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
  for (const sec of r.sections) {
    text(L, sec.title, 12, true); y -= 16;
    for (const l of sec.lines) {
      const lab = l.label.length > 70 ? l.label.slice(0, 68) + '…' : l.label;
      text(L + 8, lab, 10.5); right(l.value.length > 40 ? l.value.slice(0, 38) + '…' : l.value, 10.5); y -= 15;
    }
    y -= 8;
  }
  rule(); y -= 20;
  if (r.profit != null) {
    text(L, 'Bénéfice du jour (provisoire)', 12, true); right(ar(r.profit, cur), 12, true); y -= 15;
    text(L, 'Provisoire : la part des charges de la semaine et du mois change jusqu’à la fin de la période.', 8.5); y -= 24;
  }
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
