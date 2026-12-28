// Documents imprimables (ticket de caisse, récapitulatif, page de test). Repris de TSENA-1 :
// un document est une suite de blocs indépendants de l'imprimante ; la mise en page (32 colonnes
// pour le 58 mm, 48 pour le 80 mm) est faite au moment d'imprimer.
import type { Company } from '../settings';
import { groupDigits } from '../format';
import { shortNumber } from '../ticketNo';

export type Block =
  | { k: 'text'; s: string; align?: 'left' | 'center' | 'right'; bold?: boolean; big?: boolean; tall?: boolean; /** triple largeur et hauteur (numéro du ticket) */ huge?: boolean }
  | { k: 'pair'; l: string; r: string; bold?: boolean; big?: boolean; tall?: boolean }
  | { k: 'line'; ch?: '-' | '=' }
  | { k: 'logo'; src?: string }   // src : logo propre à ce document (ex. logo de la page), sinon celui de la société
  | { k: 'qr'; data: string }
  | { k: 'feed'; n?: number }
  | { k: 'cut' };

export interface PrintDoc { title: string; blocks: Block[] }

export type Paper = '58' | '80' | 'a4';
export const PAPERS: Record<Paper, string> = { '58': 'Ticket 58 mm', '80': 'Ticket 80 mm', a4: 'Feuille A4' };
export const colsOf = (paper: Paper) => (paper === '58' ? 32 : 48);

/** Marges du ticket, en millimètres. */
export interface Margins { top: number; bottom: number; left: number; right: number }
export const DEFAULT_MARGINS: Margins = { top: 20, bottom: 20, left: 15, right: 15 };
/** Marges par défaut selon le papier : 2 cm en haut et en bas ; 1,5 cm à gauche et à droite en 80 mm, mais seulement
 *  3 mm / 1,5 mm en 58 mm (sinon il ne resterait qu'une vingtaine de caractères par ligne). */
export const defaultMargins = (paper: Paper): Margins => (paper === '80' ? { ...DEFAULT_MARGINS } : { top: 20, bottom: 20, left: 3, right: 1.5 });
/** Largeur d'un caractère : zone imprimable (48 mm en 58 mm, 72 mm en 80 mm) / nombre de colonnes = 1,5 mm. */
const CHAR_MM = 1.5;
/** Marges gauche / droite converties en colonnes de caractères. Il reste toujours au moins 20 caractères par ligne
 *  (58 mm) ou 30 (80 mm) : au-delà, les marges sont réduites proportionnellement pour que le ticket reste lisible. */
export function marginChars(paperCols: number, m: Pick<Margins, 'left' | 'right'>) {
  let lc = Math.max(0, Math.round(m.left / CHAR_MM)), rc = Math.max(0, Math.round(m.right / CHAR_MM));
  const maxMargin = paperCols - (paperCols >= 48 ? 30 : 20);
  if (lc + rc > maxMargin) { const k = maxMargin / (lc + rc); lc = Math.floor(lc * k); rc = maxMargin - lc; }
  return { lc, rc, usable: paperCols - lc - rc, reduced: Math.round(m.left / CHAR_MM) + Math.round(m.right / CHAR_MM) > maxMargin };
}

// ---------- Mise en page en colonnes ----------
/** Espaces spéciaux (séparateurs de milliers français) → espace normal, pour que tout tienne en colonnes. */
export const clean = (s: string) => (s ?? '').replace(/[   ]/g, ' ').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[–—]/g, '-');

export function wrap(s: string, width: number): string[] {
  const out: string[] = [];
  for (const para of clean(s).split('\n')) {
    let line = '';
    for (const word of para.split(/ +/)) {
      if (!word) continue;
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ' ' + word;
      else { out.push(line); line = word; }
      while (line.length > width) { out.push(line.slice(0, width)); line = line.slice(width); }
    }
    out.push(line);
  }
  return out;
}

export interface Row { s: string; bold?: boolean; big?: boolean; /** double hauteur, largeur normale */ tall?: boolean; huge?: boolean; logo?: boolean; logoSrc?: string; cut?: boolean; qr?: string }

/**
 * Logo à dessiner pour une ligne « logo ». `allowed` : null = logos désactivés sur cette imprimante ;
 * sinon logo par défaut (société). Le logo propre au document (page) passe en premier.
 */
export const logoFor = (r: Row, allowed: string | null | undefined) => (allowed === null ? undefined : r.logoSrc || allowed || undefined);

/** Transforme les blocs en lignes de texte de largeur fixe (utilisé pour l'aperçu, l'image et l'imprimante).
 *  Marge : 2 colonnes à gauche, 1 à droite (le texte ne touche pas le bord du papier). */
export function layout(doc: PrintDoc, paperCols: number, lc = 2, rc = 1): Row[] {
  const cols = paperCols - lc - rc;
  const M = ' '.repeat(lc);
  const rows: Row[] = [];
  const M3 = ' '.repeat(Math.round(lc / 3));   // marge en caractères triples (numéro en très grand)
  const push = (r: Row) => rows.push(r.s ? { ...r, s: (r.huge ? M3 : M) + r.s } : r);
  for (const b of doc.blocks) {
    if (b.k === 'logo') rows.push({ s: '', logo: true, logoSrc: b.src });
    else if (b.k === 'qr') rows.push({ s: '', qr: b.data });
    else if (b.k === 'cut') rows.push({ s: '', cut: true });
    else if (b.k === 'feed') for (let i = 0; i < (b.n ?? 1); i++) rows.push({ s: '' });
    else if (b.k === 'line') push({ s: (b.ch ?? '-').repeat(cols) });
    else if (b.k === 'text') {
      const w = b.huge ? Math.floor(cols / 3) : b.big ? Math.floor(cols / 2) : cols;
      for (const l of wrap(b.s, w)) {
        const pad = b.align === 'center' ? Math.floor((w - l.length) / 2) : b.align === 'right' ? w - l.length : 0;
        push({ s: ' '.repeat(Math.max(0, pad)) + l, bold: b.bold, big: b.big && !b.huge, tall: b.tall, huge: b.huge });
      }
    } else {
      const r = clean(b.r);
      // Gros caractères : si le libellé et le montant ne tiennent pas sur une ligne, le libellé passe au-dessus.
      if (b.big && b.l.length + r.length + 1 > Math.floor(cols / 2)) {
        for (const l of wrap(b.l, cols)) push({ s: l, bold: true });
        if (r.length <= Math.floor(cols / 2)) push({ s: ' '.repeat(Math.floor(cols / 2) - r.length) + r, bold: true, big: true });
        else push({ s: ' '.repeat(Math.max(0, cols - r.length)) + r, bold: true, tall: true });
        continue;
      }
      const w = b.big ? Math.floor(cols / 2) : cols;
      const left = wrap(b.l, Math.max(4, w - r.length - 1));
      left.forEach((l, i) => {
        const last = i === left.length - 1;
        push({ s: last ? l + ' '.repeat(Math.max(1, w - l.length - r.length)) + r : l, bold: b.bold, big: b.big, tall: b.tall });
      });
    }
  }
  return rows;
}

export function joinDocs(title: string, docs: PrintDoc[]): PrintDoc {
  return { title, blocks: docs.flatMap((d, i) => (i < docs.length - 1 ? [...d.blocks, { k: 'cut' as const }] : d.blocks)) };
}

// ---------- Morceaux communs ----------
const T = (s: string, o: Partial<Extract<Block, { k: 'text' }>> = {}): Block => ({ k: 'text', s, ...o });
const P = (l: string, r: string, o: Partial<Extract<Block, { k: 'pair' }>> = {}): Block => ({ k: 'pair', l, r, ...o });
const L = (ch: '-' | '=' = '-'): Block => ({ k: 'line', ch });
const pad2 = (n: number) => String(n).padStart(2, '0');
export const dtFr = (iso: string) => { const d = new Date(iso); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const ar = (n: number, cur = 'Ar') => `${groupDigits(n)} ${cur}`;
const num = (n: number) => groupDigits(n);

export function header(c: Company): Block[] {
  const b: Block[] = [];
  if (c.ticket.showLogo && c.logo) b.push({ k: 'logo' });
  b.push(T(c.name, { align: 'center', bold: true, tall: true }));
  if (c.ticket.header) b.push(T(c.ticket.header, { align: 'center' }));
  if (c.address) b.push(T(c.address, { align: 'center' }));
  if (c.phone) b.push(T(`Tél : ${c.phone}`, { align: 'center' }));
  const ids = [c.nif && `NIF ${c.nif}`, c.stat && `STAT ${c.stat}`].filter(Boolean).join(' · ');
  if (ids) b.push(T(ids, { align: 'center' }));
  return b;
}

/** Ce qu'il faut d'une vente pour imprimer son ticket. */
export interface TicketSale {
  number: string; at: string; sellerName?: string; total: number; cashGiven?: number;
  lines: { name: string; qty: number; unitPrice: number; total: number }[];
  cancelled?: { at: string; reason: string; byName?: string };
  payState?: 'unpaid' | 'paid'; paidAt?: string; paidByName?: string;
}

/** Ticket de caisse. `duplicate` : réimpression (mention « DUPLICATA »). */
export function saleTicketDoc(s: TicketSale, c: Company, opts: { duplicate?: boolean } = {}): PrintDoc {
  const cur = c.currency || 'Ar';
  const b: Block[] = [...header(c), L()];
  if (opts.duplicate) b.push(T('DUPLICATA', { align: 'center', bold: true }));
  if (s.cancelled) b.push(T('*** VENTE ANNULÉE ***', { align: 'center', bold: true }));
  const unpaid = s.payState === 'unpaid' && !s.cancelled;
  if (unpaid) b.push(T('COMMANDE - NON PAYÉE', { align: 'center', bold: true, tall: true }));
  // Numéro en très grand (lettre de l'appareil + nombre sans zéros, ex. T-245) : c'est lui que la caissière tape.
  const short = shortNumber(s.number);
  b.push(T(short.length <= 7 ? `N° ${short}` : short, { align: 'center', bold: true, huge: true }));
  b.push(P(`Ticket n° ${s.number}`, ''));
  if (s.payState === 'unpaid' || (s.payState === 'paid' && s.paidAt && s.paidAt !== s.at)) b.push(P(`Commande ${dtFr(s.at)}`, s.sellerName ? `Serveur : ${s.sellerName}` : ''));
  else b.push(P(dtFr(s.at), c.ticket.showSeller && s.sellerName ? s.sellerName : ''));
  b.push(L());
  for (const l of s.lines) {
    if (l.qty === 1) b.push(P(l.name, ar(l.total, cur)));
    else { b.push(T(l.name)); b.push(P(`  ${num(l.qty)} x ${num(l.unitPrice)}`, ar(l.total, cur))); }
  }
  b.push(L('='));
  b.push(P(unpaid ? 'À PAYER' : 'TOTAL', ar(s.total, cur), { bold: true, tall: true }));
  if (unpaid) {
    b.push(L());
    b.push(T(`Présentez ce ticket à la caisse pour régler (N° ${short}).`, { align: 'center', bold: true }));
    if (c.ticket.showQr) { b.push({ k: 'qr', data: s.number }); b.push(T(s.number, { align: 'center' })); }
  } else b.push(P('Paiement', 'ESPÈCES'));
  if (!unpaid && s.paidAt && s.paidAt !== s.at) b.push(P(`Payée ${dtFr(s.paidAt)}`, s.paidByName ? `Caisse : ${s.paidByName}` : ''));
  if (!unpaid && s.cashGiven != null && s.cashGiven > 0) {
    b.push(P('Reçu', ar(s.cashGiven, cur)));
    b.push(P('Rendu', ar(Math.max(0, s.cashGiven - s.total), cur), { bold: true }));
  }
  if (s.cancelled) { b.push(L()); b.push(T(`Annulée le ${dtFr(s.cancelled.at)}${s.cancelled.byName ? ' par ' + s.cancelled.byName : ''}`)); b.push(T(`Motif : ${s.cancelled.reason}`)); }
  b.push(L());
  if (c.ticket.footer) b.push(T(c.ticket.footer, { align: 'center', bold: true }));
  return { title: `Ticket ${s.number}`, blocks: b };
}

/** Récapitulatif imprimable (fin de journée, par vendeur…) : une suite de sections « libellé / montant ». */
export function summaryDoc(c: Company, title: string, subtitle: string, sections: { title: string; rows: [string, string, boolean?][] }[]): PrintDoc {
  const b: Block[] = [...header(c), L(), T(title, { align: 'center', bold: true }), T(subtitle, { align: 'center' })];
  for (const s of sections) {
    b.push(L()); b.push(T(s.title, { bold: true }));
    for (const [l, r, bold] of s.rows) b.push(P(l, r, bold ? { bold: true } : {}));
  }
  b.push(L()); b.push(T(`Imprimé le ${dtFr(new Date().toISOString())}`, { align: 'center' }));
  return { title, blocks: b };
}

/** Reçu de versement (mouvement de trésorerie, jamais une dépense) : deux lignes de signature. */
export function payoutReceiptDoc(c: Company, x: { id: string; date: string; time: string; amount: number; receivedBy: string; handedBy?: string; note?: string; byName?: string }, weekLabel: string): PrintDoc {
  const cur = c.currency || 'Ar';
  const amt = `${Math.round(x.amount).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} ${cur}`;
  const b: Block[] = [...header(c), L(), T('REÇU DE VERSEMENT', { align: 'center', bold: true }), T(`N° V-${x.id.replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase()}`, { align: 'center' }), L(),
    P('Date', `${x.date.slice(8)}/${x.date.slice(5, 7)}/${x.date.slice(0, 4)} ${x.time}`), P('Semaine', weekLabel.replace(/(\d\d\/\d\d)\/\d{4}/g, '$1')), P('Remis par', x.handedBy || 'L’Administrateur'), P('Reçu par', x.receivedBy || 'Le grand patron'),
    ...(x.note ? [T(`Observation : ${x.note}`)] : []), L('='), P('MONTANT', amt, { bold: true, tall: true }), L('='),
    T('Signature de la personne qui verse :'), { k: 'feed', n: 3 }, T('Signature de la personne qui reçoit :'), { k: 'feed', n: 3 }, L(),
    T(`Imprimé le ${dtFr(new Date().toISOString())}`, { align: 'center' })];
  return { title: `Reçu de versement ${x.date}`, blocks: b };
}

export function testDoc(c: Company, printerName: string): PrintDoc {
  return {
    title: 'Page de test',
    blocks: [...header(c), L(), T('PAGE DE TEST', { align: 'center', bold: true }), T(printerName, { align: 'center' }), L(),
      T('Accents : é è à ç ê ô û ï É'), P('Henakisoa', ar(4000)), P('TOTAL', ar(4000), { bold: true, tall: true }), L(),
      T('Si ce ticket est lisible, l’imprimante est prête.', { align: 'center' })],
  };
}
