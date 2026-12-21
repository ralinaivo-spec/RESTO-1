// Export Excel complet (comme TSENA-1) : un classeur avec une feuille par type de données, pour les archives ou le comptable.
// Les mots de passe, codes et photos ne sont jamais exportés.
import { destLabel } from './margin';
import { all } from './db';
import type { Sale } from './sales';
import { amountOnly, type Category, type Expense } from './expenses';
import type { Closing, Contribution, Payout } from './cash';
import type { DayMenu, MenuItem, MenuType } from './menus';
import type { User } from './auth';
import { writeXlsx, type OutSheet } from './xlsx';

const N = { number: true, width: 13 };
export function exportSheets(): OutSheet[] {
  const types = new Map(all<MenuType>('menuTypes').map((t) => [t.id, t.name]));
  const items = all<MenuItem>('menuItems');
  const itemName = new Map(items.map((i) => [i.id, i.name]));
  const roles = new Map(all<any>('roles').map((r) => [r.id, r.name]));
  const sales = all<Sale>('sales').slice().sort((a, b) => a.at.localeCompare(b.at));
  return [
    { name: 'Ventes', columns: [{ header: 'Date', width: 11 }, { header: 'Heure', width: 8 }, { header: 'Numéro', width: 13 }, { header: 'Type', width: 10 }, { header: 'Total', ...N }, { header: 'Vendeur', width: 18 }, { header: 'Paiement', width: 11 }, { header: 'Payée le', width: 17 }, { header: 'Encaissée par', width: 18 }, { header: 'Motif d’annulation', width: 22 }],
      rows: sales.map((s) => [s.date, s.at.slice(11, 16), s.number, s.kind === 'cancel' ? 'Annulation' : 'Vente', s.total, s.sellerName ?? '',
        s.kind === 'cancel' ? '' : s.payState === 'unpaid' ? 'Non payée' : 'Payée', s.kind === 'cancel' ? '' : s.payState === 'unpaid' ? '' : s.paidAt ? `${s.paidDate ?? s.date} ${new Date(s.paidAt).toTimeString().slice(0, 5)}` : `${s.date} ${s.at.slice(11, 16)}`,
        s.kind === 'cancel' ? '' : s.paidByName ?? (s.payState === 'unpaid' ? '' : s.sellerName ?? ''), s.reason ?? '']) },
    { name: 'Lignes de vente', columns: [{ header: 'Date', width: 11 }, { header: 'Numéro', width: 13 }, { header: 'Type de menu', width: 16 }, { header: 'Menu', width: 20 }, { header: 'Quantité', ...N }, { header: 'Prix unitaire payé', ...N }, { header: 'Prix par défaut', ...N }, { header: 'Montant', ...N }],
      rows: sales.flatMap((s) => s.lines.map((l: any) => [s.date, s.number, l.typeName, l.name, l.qty, l.unitPrice, l.defaultPrice ?? l.unitPrice, l.qty * l.unitPrice])) },
    { name: 'Dépenses et recettes', columns: [{ header: 'Date', width: 11 }, { header: 'Heure', width: 8 }, { header: 'Sens', width: 9 }, { header: 'Catégorie', width: 22 }, { header: 'Imputation', width: 11 }, { header: 'Description', width: 26 }, { header: 'Menu concerné', width: 16 }, { header: 'Quantité', ...N }, { header: 'Unité', width: 8 }, { header: 'Prix unitaire', ...N }, { header: 'Total', ...N }, { header: 'Payé par', width: 10 }, { header: 'Saisi par', width: 16 }],
      rows: all<Expense>('expenses').slice().sort((a, b) => a.at.localeCompare(b.at)).map((e) => [e.date, e.time, e.flow === 'income' ? 'Recette' : 'Dépense', e.categoryName, ({ day: 'Jour', week: 'Semaine', month: 'Mois' } as any)[e.imputation] ?? e.imputation, e.description, e.flow === 'expense' ? destLabel(e) : '', ...(amountOnly(e) ? ['', '', ''] : [e.qty, e.unit, e.unitPrice]), e.total, ({ cash: 'Caisse (Gérante)', admin: 'Administrateur', owner: 'Propriétaire' } as any)[e.paidBy] ?? e.paidBy, e.byName ?? '']) },
    { name: 'Versements', columns: [{ header: 'Date', width: 11 }, { header: 'Heure', width: 8 }, { header: 'Montant', ...N }, { header: 'Reçu par', width: 18 }, { header: 'Saisi par', width: 18 }, { header: 'Observation', width: 26 }, { header: 'État', width: 10 }],
      rows: (() => { const l = all<Payout>('payouts'); const cancelled = new Set(l.filter((p) => p.cancelOf).map((p) => p.cancelOf)); return l.filter((p) => !p.cancelOf).sort((a, b) => a.at.localeCompare(b.at)).map((p) => [p.date, p.time, p.amount, p.receivedBy, p.byName ?? '', p.note ?? '', cancelled.has(p.id) ? 'Annulé' : 'Valide']); })() },
    { name: 'Apports du propriétaire', columns: [{ header: 'Date de caisse', width: 12 }, { header: 'Heure', width: 8 }, { header: 'Montant', ...N }, { header: 'Apporté par', width: 18 }, { header: 'Saisi par', width: 18 }, { header: 'Observation', width: 26 }, { header: 'État', width: 10 }],
      rows: (() => { const l = all<Contribution>('contributions'); const cancelled = new Set(l.filter((p) => p.cancelOf).map((p) => p.cancelOf)); return l.filter((p) => !p.cancelOf).sort((a, b) => a.at.localeCompare(b.at)).map((p) => [p.date, p.time, p.amount, p.givenBy, p.byName ?? '', p.note ?? '', cancelled.has(p.id) ? 'Annulé' : 'Valide']); })() },
    { name: 'Caisse journalière', columns: [{ header: 'Date', width: 11 }, { header: 'État', width: 10 }, { header: 'Fonds de caisse', ...N }, { header: 'Théorique', ...N }, { header: 'Compté', ...N }, { header: 'Écart', ...N }, { header: 'Clôturée par', width: 18 }, { header: 'Note', width: 24 }],
      rows: all<Closing>('closings').slice().sort((a, b) => a.date.localeCompare(b.date)).map((c) => [c.date, c.status === 'closed' ? 'Clôturée' : 'Ouverte', c.opening ?? null, c.theoretical ?? null, c.counted ?? null, c.gap ?? null, c.closedByName ?? '', c.note ?? '']) },
    { name: 'Menus et prix', columns: [{ header: 'Type de menu', width: 18 }, { header: 'Menu', width: 22 }, { header: 'Prix', ...N }, { header: 'Actif', width: 8 }],
      rows: items.slice().sort((a, b) => (types.get(a.typeId) ?? '').localeCompare(types.get(b.typeId) ?? '', 'fr') || a.order - b.order).map((i) => [types.get(i.typeId) ?? '', i.name, i.price, i.active ? 'Oui' : 'Non']) },
    { name: 'Menus du jour', columns: [{ header: 'Date', width: 11 }, { header: 'Menu', width: 22 }, { header: 'Prix du jour', ...N }],
      rows: all<DayMenu>('dayMenus').slice().sort((a, b) => a.date.localeCompare(b.date)).flatMap((m) => m.lines.map((l) => [m.date, itemName.get(l.itemId) ?? '?', l.price])) },
    { name: 'Catégories', columns: [{ header: 'Catégorie', width: 26 }, { header: 'Sens', width: 9 }, { header: 'Imputation', width: 11 }, { header: 'Active', width: 8 }],
      rows: all<Category>('expenseCategories').map((c) => [c.name, c.flow === 'income' ? 'Recette' : 'Dépense', ({ day: 'Jour', week: 'Semaine', month: 'Mois' } as any)[c.imputation] ?? c.imputation, c.active ? 'Oui' : 'Non']) },
    { name: 'Utilisateurs', columns: [{ header: 'Nom d’utilisateur', width: 16 }, { header: 'Nom', width: 22 }, { header: 'Rôle', width: 20 }, { header: 'E-mail', width: 24 }, { header: 'Actif', width: 8 }],
      rows: all<User>('users').map((u) => [u.username, u.fullName, roles.get(u.roleId) ?? u.roleId, u.email ?? '', u.active ? 'Oui' : 'Non']) },
  ];
}
export const exportAllXlsx = () => writeXlsx(exportSheets());
