// Ventes : panier, numéros de ticket, récapitulatif, annulations, mise en page du ticket (sans navigateur).
declare const process: { exit(code?: number): never };
import { addToCart, cancelMap, cartTotal, checkDeviceCode, defaultDeviceCode, nextTicketNumber, recap, type CartLine, type Sale } from '../src/lib/sales';
import { colsOf, layout, saleTicketDoc } from '../src/lib/print/doc';
import { DEFAULT_COMPANY } from '../src/lib/settings';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

// Panier
const hena = { itemId: 'a', typeId: 't1', name: 'Henakisoa', typeName: 'Vary sy laoka', unitPrice: 4000 };
const nem = { itemId: 'c', typeId: 't2', name: 'Nem', typeName: 'Snack', unitPrice: 500 };
let cart: CartLine[] = [];
cart = addToCart(cart, hena); cart = addToCart(cart, hena); cart = addToCart(cart, nem, 4);
ok(cart.length === 2 && cart[0].qty === 2 && cart[1].qty === 4, 'panier : même menu regroupé, quantités cumulées');
ok(cartTotal(cart) === 10000, 'panier : 2 × 4 000 + 4 × 500 = 10 000 Ar');
cart = addToCart(cart, nem, -4);
ok(cart.length === 1 && cartTotal(cart) === 8000, 'panier : quantité ramenée à 0 = ligne retirée');

// Numéros de ticket
ok(nextTicketNumber('C1', 0, []).number === 'C1-000001', 'premier ticket : C1-000001');
ok(nextTicketNumber('C1', 244, []).number === 'C1-000245', 'compteur de l’appareil : C1-000245');
const old = [{ number: 'C1-000300', kind: 'sale' as const }, { number: 'C2-000900', kind: 'sale' as const }, { number: 'C1-000999', kind: 'cancel' as const }];
ok(nextTicketNumber('C1', 12, old).number === 'C1-000301', 'compteur perdu : reprend après le plus grand numéro déjà vendu (jamais deux fois le même)');
ok(checkDeviceCode('C1') === null && checkDeviceCode('T') === null && checkDeviceCode('BAR') !== null && checkDeviceCode('1C') !== null && checkDeviceCode('t') !== null && checkDeviceCode('CAISSE') !== null, 'lettre de ticket : 1 ou 2 caractères majuscules, commence par une lettre');
ok(defaultDeviceCode('k7x-91') === 'CK7', 'code de caisse par défaut tiré de l’appareil');

// Récapitulatif et annulations
const base = { createdAt: '', updatedAt: '' };
const line = (l: typeof hena, qty: number) => ({ itemId: l.itemId, typeId: l.typeId, name: l.name, typeName: l.typeName, qty, unitPrice: l.unitPrice, total: qty * l.unitPrice });
const S = (id: string, at: string, seller: string, lines: ReturnType<typeof line>[]): Sale => ({ ...base, id, kind: 'sale', number: 'C1-' + id, date: '2026-12-10', at, lines, total: lines.reduce((s, l) => s + l.total, 0), sellerId: seller, sellerName: seller });
const s1 = S('1', '2026-12-10T09:15:00', 'Soa', [line(hena, 2), line(nem, 4)]);
const s2 = S('2', '2026-12-10T12:05:00', 'Soa', [line(hena, 1)]);
const s3 = S('3', '2026-12-10T12:40:00', 'Hery', [line(nem, 2)]);
const c2: Sale = { ...base, id: 'x', kind: 'cancel', number: s2.number, date: s2.date, at: '2026-12-10T12:10:00', lines: s2.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s2.total, cancelOf: '2', reason: 'erreur', authorizedByName: 'Fara' };
const r = recap([s1, s2, s3, c2]);
ok(cancelMap([s1, s2, c2]).get('2')?.id === 'x', 'annulation reliée à sa vente');
ok(r.total === 11000 && r.count === 2, 'chiffre du jour : 10 000 + 1 000 = 11 000 Ar, vente annulée exclue');
ok(r.cancelledCount === 1 && r.cancelledTotal === 4000, 'annulations comptées à part : 1 vente, 4 000 Ar');
ok(r.average === 5500, 'montant moyen par vente : 5 500 Ar');
const rh = r.byItem.find((i) => i.name === 'Henakisoa');
ok(rh?.qty === 2 && rh.total === 8000 && r.byItem.find((i) => i.name === 'Nem')?.qty === 6, 'par menu : quantités sans la vente annulée');
ok(r.byType.find((t) => t.name === 'Snack')?.total === 3000, 'par type : Snack 3 000 Ar');
ok(r.bySeller.map((s) => `${s.name}:${s.total}`).join() === 'Soa:10000,Hery:1000', 'par vendeur');
ok(r.byHour.map((h) => `${h.hour}:${h.count}`).join() === '9:1,12:1', 'par heure');

// Ticket
const c = { ...DEFAULT_COMPANY, name: 'Chez Fara', ticket: { ...DEFAULT_COMPANY.ticket, footer: 'Misaotra !' } } as any;
const doc = saleTicketDoc({ ...s1, cashGiven: 15000 }, c);
for (const paper of ['58', '80'] as const) {
  const rows = layout(doc, colsOf(paper));
  const w = colsOf(paper);
  ok(rows.every((x) => x.s.length <= w), `ticket ${paper} mm : aucune ligne ne dépasse ${w} caractères`);
  const txt = rows.map((x) => x.s).join('\n');
  ok(txt.includes('C1-1') && txt.includes('TOTAL') && txt.includes('10 000 Ar') && txt.includes('Rendu') && txt.includes('5 000 Ar') && txt.includes('ESPÈCES'), `ticket ${paper} mm : numéro, total, reçu et rendu, espèces`);
}
const dup = layout(saleTicketDoc({ ...s1, cancelled: { at: '2026-12-10T12:10:00', reason: 'erreur' } }, c, { duplicate: true }), 32).map((x) => x.s).join('\n');
ok(dup.includes('DUPLICATA') && dup.includes('ANNULÉE') && dup.includes('Motif : erreur'), 'réimpression : DUPLICATA, vente annulée et motif');

console.log(fail ? `\n${fail} échec(s)` : '\nVentes : tout est OK');
process.exit(fail ? 1 : 0);
