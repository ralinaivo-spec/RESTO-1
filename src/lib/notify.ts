// Notifications (mécanisme repris de TSENA-1, contenu du restaurant) : calculées à partir des données.
// Un problème réglé disparaît tout seul. Chacune peut être fermée (×) : elle revient plus tard selon son importance
// (urgente : 1 h, importante : 2 h, information : 5 h), reportée (1 h, 3 h, demain, pas aujourd'hui) ou masquée
// « ne plus afficher » tant que le problème reste le même. Réglage propre à chaque appareil.
import { useMemo } from 'react';
import { AUDIT_LABELS, can, useCurrentUser } from './auth';
import { getMeta, setMeta, useMeta, useTable } from './db';
import { perm } from './permissions';
import { weekSummary, type Closing, type Payout } from './cash';
import { addDays, mondayOf } from './period';
import { groupDigits, ymd } from './format';
import { cancelMap, unpaidSales, type Sale } from './sales';
import type { Expense } from './expenses';
import type { DayMenu } from './menus';

export type Level = 'urgent' | 'important' | 'info';
export const SNOOZE_H: Record<Level, number> = { urgent: 1, important: 2, info: 5 };
export const LEVEL_LABEL: Record<Level, string> = { urgent: 'Urgent', important: 'Important', info: 'Information' };
export interface Notif { id: string; level: Level; title: string; text?: string; href?: string }

type Snoozes = Record<string, string>;
export function snooze(id: string, hours: number | 'today') {
  const until = hours === 'today' ? (() => { const d = new Date(); d.setHours(23, 59, 59, 0); return d; })() : new Date(Date.now() + hours * 3600_000);
  const cur = { ...getMeta<Snoozes>('notifSnooze', {}) };
  for (const [k, v] of Object.entries(cur)) if (v < new Date().toISOString()) delete cur[k];
  cur[id] = until.toISOString();
  return setMeta('notifSnooze', cur);
}
export const unsnooze = (id: string) => { const cur = { ...getMeta<Snoozes>('notifSnooze', {}) }; delete cur[id]; return setMeta('notifSnooze', cur); };
export function snoozeTomorrow(id: string) {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0);
  return snooze(id, (d.getTime() - Date.now()) / 3600_000);
}

type Hidden = Record<string, { at: string; title: string }>;
export const notifSig = (n: Pick<Notif, 'id' | 'title'>) => `${n.id}|${n.title}`;
export function hideNotif(n: Notif) {
  const cur = { ...getMeta<Hidden>('notifHidden', {}) };
  cur[notifSig(n)] = { at: new Date().toISOString(), title: n.title };
  const keep = Object.entries(cur).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 300);
  return setMeta('notifHidden', Object.fromEntries(keep));
}
export function unhideNotif(sig: string) { const cur = { ...getMeta<Hidden>('notifHidden', {}) }; delete cur[sig]; return setMeta('notifHidden', cur); }
export const hiddenNotifs = () => getMeta<Hidden>('notifHidden', {});

const frDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' });

/** Calcul pur (testable) des notifications du restaurant. */
export function computeNotifications(d: {
  today: string; hour: number; allowed: (p: string) => boolean;
  sales: Sale[]; expenses: Expense[]; closings: Closing[]; payouts: Payout[]; contributions?: any[]; dayMenus: DayMenu[];
  conflicts: { resolved?: boolean; tbl?: string; recId?: string; field?: string }[]; audits?: { id: string; at: string; action: string; userName?: string; review?: string }[]; lastFile: string | null; lastCloud: string | null; now: number;
}): Notif[] {
  const out: Notif[] = [];
  const { today } = d;
  // Journées passées avec des ventes mais pas clôturées (7 derniers jours).
  if (d.allowed(perm('cash', 'validate'))) {
    const open: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const day = addDays(today, -i);
      if (!d.sales.some((s) => s.date === day)) continue;
      if (d.closings.find((c) => c.date === day)?.status !== 'closed') open.push(day);
    }
    if (open.length) out.push({ id: `cloture:${open.join(',')}`, level: 'urgent', title: `${open.length} journée(s) de caisse pas encore clôturée(s)`, text: open.slice(0, 4).map(frDay).join(', '), href: '#/caisse-du-jour' });
  }
  // Écart de caisse à la clôture (7 derniers jours) : à expliquer.
  if (d.allowed(perm('cash', 'validate'))) {
    const gaps = d.closings.filter((c: any) => c.status === 'closed' && c.gap && Math.abs(c.gap) >= 1 && c.date >= addDays(today, -7)).sort((a: any, b: any) => b.date.localeCompare(a.date));
    if (gaps.length) out.push({ id: `ecart:${gaps.map((g: any) => g.date + '=' + g.gap).join(',')}`, level: 'important', title: `${gaps.length} écart(s) de caisse à la clôture`, text: gaps.slice(0, 3).map((g: any) => `${frDay(g.date)} : ${g.gap > 0 ? '+' : '−'}${groupDigits(Math.abs(g.gap))} Ar`).join(' · '), href: '#/caisse-du-jour' });
  }
  // Menu du jour pas encore préparé.
  if (d.allowed(perm('dayMenu', 'add')) && !d.dayMenus.some((m) => m.date === today && m.lines?.length)) {
    out.push({ id: `menu:${today}`, level: 'important', title: 'Menu du jour pas encore préparé', text: 'La caisse propose seulement les plats du menu du jour.', href: '#/menu-du-jour' });
  }
  // Semaine terminée pas entièrement versée au propriétaire (4 dernières semaines).
  if (d.allowed(perm('payouts', 'add'))) {
    const weeks: { from: string; remaining: number }[] = [];
    for (let i = 1; i <= 4; i++) {
      const w = weekSummary(addDays(mondayOf(today), -7 * i), d);
      if (w.remaining > 0 && (w.sales > 0 || w.paid > 0)) weeks.push({ from: w.range.from, remaining: w.remaining });
    }
    if (weeks.length) out.push({ id: `versement:${weeks.map((w) => w.from + '=' + w.remaining).join(',')}`, level: 'important', title: `${weeks.length} semaine(s) terminée(s) pas entièrement versée(s)`, text: `Semaine du ${frDay(weeks[0].from)} : reste ${groupDigits(weeks[0].remaining)} Ar à verser`, href: '#/versements' });
  }
  // Ventes non payées : clients pas (encore) passés à la caisse.
  if (d.allowed('sales.pay') || d.allowed(perm('cash', 'validate'))) {
    const unpaid = unpaidSales(d.sales, cancelMap(d.sales)).filter((s) => s.date >= addDays(today, -7));
    const old = unpaid.filter((s) => s.date < today);
    const late = unpaid.filter((s) => s.date === today && d.now - new Date(s.at).getTime() > 30 * 60_000);
    const sum = (l: Sale[]) => groupDigits(l.reduce((a, s) => a + s.total, 0)) + ' Ar';
    if (old.length) out.push({ id: `nonpaye-avant:${old.map((s) => s.id).join(',')}`, level: 'urgent', title: `${old.length} vente(s) non payée(s) des jours précédents`, text: `${old.slice(0, 4).map((s) => s.number).join(', ')}${old.length > 4 ? '…' : ''} · ${sum(old)}`, href: `#/ventes?statut=non-payees&jour=${old[0].date}` });
    if (late.length) out.push({ id: `nonpaye:${late.map((s) => s.id).join(',')}`, level: 'important', title: `${late.length} vente(s) non payée(s) depuis plus de 30 min`, text: `${late.slice(0, 4).map((s) => s.number).join(', ')}${late.length > 4 ? '…' : ''} · ${sum(late)} : le client est-il passé à la caisse ?`, href: `#/ventes?statut=non-payees&jour=${today}` });
  }
  // Même ticket encaissé sur deux appareils hors connexion : un seul paiement est gardé, à vérifier.
  if (d.allowed('sales.pay') || d.allowed(perm('cash', 'validate'))) {
    const dbl = d.conflicts.filter((c) => !c.resolved && c.tbl === 'sales' && (c.field === 'paidAt' || c.field === 'paidById'));
    const ids = [...new Set(dbl.map((c) => c.recId))];
    if (ids.length) out.push({ id: `double:${ids.join(',')}`, level: 'urgent', title: `${ids.length} ticket(s) encaissé(s) sur deux appareils`, text: `${d.sales.filter((s) => ids.includes(s.id)).map((s) => s.number).join(', ')} : compté une seule fois dans la caisse. Vérifiez la monnaie rendue.`, href: '#/parametres/cloud' });
  }
  // Actions importantes (annulation, restauration, remise à zéro, mot de passe…) à vérifier par un administrateur.
  if (d.allowed(perm('audit', 'validate'))) {
    const todo = (d.audits ?? []).filter((a) => a.review === 'todo').sort((a, b) => b.at.localeCompare(a.at));
    if (todo.length) out.push({ id: `audit:${todo[0].id}`, level: 'urgent', title: `${todo.length} action(s) importante(s) à vérifier`, text: todo.slice(0, 3).map((a) => `${AUDIT_LABELS[a.action] ?? a.action} (${a.userName ?? '—'}, ${new Date(a.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})`).join(' · '), href: '#/journal' });
  }
  if (d.allowed(perm('sync', 'view'))) {
    const n = d.conflicts.filter((c) => !c.resolved).length;
    if (n) out.push({ id: 'conflits', level: 'important', title: `${n} conflit(s) de synchronisation à vérifier`, href: '#/parametres/cloud' });
  }
  if (d.allowed(perm('backup', 'view'))) {
    const last = [d.lastFile, d.lastCloud].filter(Boolean).sort().pop() as string | undefined;
    if (!last || d.now - new Date(last).getTime() > 7 * 86400_000) out.push({ id: 'sauvegarde', level: 'info', title: last ? 'Pas de sauvegarde hors de l’appareil depuis plus de 7 jours' : 'Aucune sauvegarde hors de l’appareil', text: 'Téléchargez un fichier de sauvegarde ou reliez l’appareil au cloud.', href: '#/parametres/sauvegarde' });
  }
  const rank: Record<Level, number> = { urgent: 0, important: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Notifications de l'utilisateur connecté, avec l'heure de rappel si elles sont reportées. */
export function useNotifications(): (Notif & { until?: string })[] {
  const user = useCurrentUser();
  useTable('roles');
  const sales = useTable<Sale>('sales'); const expenses = useTable<Expense>('expenses'); const closings = useTable<Closing>('closings');
  const payouts = useTable<Payout>('payouts'); const contributions = useTable<any>('contributions'); const dayMenus = useTable<DayMenu>('dayMenus'); const conflicts = useTable<any>('syncConflicts'); const audits = useTable<any>('audit');
  const snoozes = useMeta<Snoozes>('notifSnooze', {});
  const hidden = useMeta<Hidden>('notifHidden', {});
  const lastFile = useMeta<string | null>('lastFileBackup', null); const lastCloud = useMeta<string | null>('lastCloudCopy', null);
  const minute = Math.floor(Date.now() / 60000);
  const list = useMemo(() => user ? computeNotifications({
    today: ymd(), hour: new Date().getHours(), allowed: (p) => can(user, p),
    sales, expenses, closings, payouts, contributions, dayMenus, conflicts, audits, lastFile, lastCloud, now: Date.now(),
  }) : [], [user, sales, expenses, closings, payouts, contributions, dayMenus, conflicts, audits, lastFile, lastCloud, minute]);
  const now = new Date().toISOString();
  return list.filter((n) => !hidden[notifSig(n)]).map((n) => ({ ...n, until: snoozes[n.id] && snoozes[n.id] > now ? snoozes[n.id] : undefined }));
}
