// Aperçu du ticket de caisse (58 ou 80 mm) et impression d'essai par le menu d'impression du système.
// L'impression directe sur imprimante thermique (USB / Bluetooth, module de TSENA-1) arrive avec les ventes (phase 5).
import type { Company } from '../lib/settings';
import { money } from '../lib/format';

export interface TicketLine { name: string; qty: number; unitPrice: number }
export interface TicketData { number: string; at: Date; seller?: string; lines: TicketLine[] }

export const SAMPLE_TICKET: TicketData = {
  number: 'C1-000001', at: new Date(), seller: 'Vendeuse',
  lines: [{ name: 'Henakisoa', qty: 2, unitPrice: 4000 }, { name: 'Nem', qty: 4, unitPrice: 500 }, { name: 'Jus naturel', qty: 1, unitPrice: 2000 }],
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const pad = (n: number) => String(n).padStart(2, '0');

/** HTML du ticket : le même pour l'aperçu à l'écran et l'impression. */
export function ticketHtml(c: Company, t: TicketData): string {
  const total = t.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const d = t.at;
  const when = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const k = c.ticket;
  return `<div class="tk tk-${k.paper}">
  ${k.showLogo && c.logo ? `<img class="tk-logo" src="${c.logo}" alt="">` : ''}
  <div class="tk-name">${esc(c.name)}</div>
  ${k.header ? `<div class="tk-c">${esc(k.header)}</div>` : ''}
  ${c.address ? `<div class="tk-c">${esc(c.address)}</div>` : ''}
  ${c.phone ? `<div class="tk-c">Tél. ${esc(c.phone)}</div>` : ''}
  ${c.nif || c.stat ? `<div class="tk-c">${c.nif ? 'NIF ' + esc(c.nif) : ''}${c.nif && c.stat ? ' · ' : ''}${c.stat ? 'STAT ' + esc(c.stat) : ''}</div>` : ''}
  <div class="tk-sep"></div>
  <div class="tk-row"><span>Ticket n° ${esc(t.number)}</span></div>
  <div class="tk-row"><span>${when}</span>${k.showSeller && t.seller ? `<span>${esc(t.seller)}</span>` : ''}</div>
  <div class="tk-sep"></div>
  ${t.lines.map((l) => `<div class="tk-item">${esc(l.name)}</div><div class="tk-row"><span>${l.qty} × ${money(l.unitPrice, c.currency)}</span><span>${money(l.qty * l.unitPrice, c.currency)}</span></div>`).join('')}
  <div class="tk-sep"></div>
  <div class="tk-row tk-total"><span>TOTAL</span><span>${money(total, c.currency)}</span></div>
  <div class="tk-row"><span>Paiement</span><span>ESPÈCES</span></div>
  <div class="tk-sep"></div>
  ${k.footer ? `<div class="tk-c tk-footer">${esc(k.footer)}</div>` : ''}
</div>`;
}

export const TICKET_CSS = `
.tk{font-family:ui-monospace,Menlo,Consolas,monospace;color:#000;background:#fff;padding:3mm 2mm;box-sizing:border-box;line-height:1.35}
.tk-58{width:58mm;font-size:11px}.tk-80{width:80mm;font-size:12.5px}
.tk-logo{display:block;margin:0 auto 2mm;max-width:60%;max-height:22mm;object-fit:contain;filter:grayscale(1)}
.tk-name{text-align:center;font-weight:700;font-size:1.25em;margin-bottom:1mm}
.tk-c{text-align:center}.tk-footer{margin-top:1mm;font-weight:600}
.tk-sep{border-top:1px dashed #000;margin:2mm 0}
.tk-row{display:flex;justify-content:space-between;gap:2mm}
.tk-item{font-weight:600;margin-top:1mm}
.tk-total{font-weight:700;font-size:1.2em}`;

export function TicketPreview({ company, data = SAMPLE_TICKET }: { company: Company; data?: TicketData }) {
  return (
    <div className="ticket-stage">
      <style>{TICKET_CSS}</style>
      <div className="ticket-paper" dangerouslySetInnerHTML={{ __html: ticketHtml(company, data) }} />
    </div>
  );
}

/** Imprime le ticket via le menu d'impression du système (fenêtre cachée au format du papier). */
export function printTicket(company: Company, data: TicketData = SAMPLE_TICKET) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const w = company.ticket.paper;
  const one = ticketHtml(company, data);
  const copies = Math.max(1, Math.min(5, company.ticket.copies || 1));
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ticket</title><style>@page{size:${w}mm auto;margin:0}body{margin:0}${TICKET_CSS}.cut{page-break-after:always}</style></head><body>${Array.from({ length: copies }, () => `<div class="cut">${one}</div>`).join('')}</body></html>`);
  doc.close();
  const go = () => { frame.contentWindow!.focus(); frame.contentWindow!.print(); setTimeout(() => frame.remove(), 1500); };
  const img = doc.querySelector('img');
  if (img && !img.complete) img.onload = img.onerror = go; else setTimeout(go, 50);
}
