// Tableau de bord de l'accueil, selon les droits de la personne.
import { useMemo, type ReactNode } from 'react';
import { useCan, useCurrentUser } from '../lib/auth';
import { useTable } from '../lib/db';
import { money, ymd } from '../lib/format';
import { daySummary, weekSummary } from '../lib/cash';
import { addDays } from '../lib/period';
import { perm } from '../lib/permissions';
import { buildReport } from '../lib/reports';
import { recap, visibleSales } from '../lib/sales';
import type { DayMenu } from '../lib/menus';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Card, Notice } from '../ui/kit';
import { PeriodPicker, usePeriod } from '../ui/period';
import { ReportBody, useReportData } from './Reports';

const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function Dashboard() {
  const can = useCan();
  const me = useCurrentUser();
  const c = useCompany();
  const d = useReportData();
  const dayMenus = useTable<DayMenu>('dayMenus');
  const p = usePeriod('day');
  const today = ymd();
  // Vue d'ensemble : toutes les ventes ET (rapports ou bénéfice du jour). Gérante : sans rapports ni charges du mois.
  const reports = can(perm('reports', 'view'));
  const dayProfit = can('finance.dayProfit');
  const full = can('sales.all') && (reports || dayProfit);
  const todayRep = useMemo(() => (full && !reports ? buildReport({ from: ymd(), to: ymd() }, d) : null), [full, reports, d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  const rep = useMemo(() => (full && reports ? buildReport(p.range, d) : null), [full, reports, p.range.from, p.range.to, d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  if (!can(perm('dashboard', 'view'))) return null;
  const cur = c.currency;

  const alerts: ReactNode[] = [];
  if (!dayMenus.some((m) => m.date === today && m.lines.length) && (can(perm('dayMenu', 'add')) || can(perm('sales', 'add'))))
    alerts.push(<Notice key="dm" kind="warn">Le menu du jour n’est pas encore composé : la caisse n’a rien à vendre. {can(perm('dayMenu', 'add')) && <a className="link inline" href="#/menu-du-jour">Composer le menu du jour</a>}</Notice>);
  const y = addDays(today, -1);
  if (can(perm('cash', 'validate')) && d.sales.some((s) => s.date === y) && d.closings.find((x) => x.date === y)?.status !== 'closed')
    alerts.push(<Notice key="cl" kind="warn">La caisse d’hier n’a pas été clôturée. <a className="link inline" href="#/caisse-du-jour">Ouvrir la caisse du jour</a></Notice>);

  // Vendeuse : ses propres ventes du jour.
  if (!full) {
    const mine = visibleSales(me, d.sales.filter((s) => s.date === today));
    const r = recap(mine);
    const last = mine.filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
    return (
      <div className="stack" data-testid="dashboard">
        {alerts.length > 0 && <div className="alerts">{alerts}</div>}
        <div className="kpis">
          <div className="kpi"><span>Mes ventes aujourd’hui</span><strong data-testid="my-sales">{money(r.total, cur)}</strong><small className="muted">{r.count} vente{r.count > 1 ? 's' : ''}{r.unpaidCount ? ` · dont ${r.unpaidCount} non payée${r.unpaidCount > 1 ? 's' : ''}` : ''}</small></div>
          <div className="kpi"><span>Montant moyen par vente</span><strong>{money(r.average, cur)}</strong></div>
          <div className="kpi"><span>Annulations</span><strong>{r.cancelledCount}</strong></div>
        </div>
        {can(perm('sales', 'add')) && <div><a className="btn btn-primary btn-lg" href="#/caisse"><Icon name="cash" /> Ouvrir la caisse</a></div>}
        {last.length > 0 && (
          <Card title="Mes derniers tickets" icon="receipt">
            <div className="list">{last.map((s) => <div key={s.id} className="list-item static"><div className="li-main"><div className="li-title">{s.number} · {time(s.at)}</div><div className="li-sub">{s.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}</div></div><strong className="num">{money(s.total, cur)}</strong></div>)}</div>
          </Card>
        )}
      </div>
    );
  }

  const ds = daySummary(today, d);
  const ws = weekSummary(today, d);
  // 1.8.6 : comptage à l'aveugle. Sans le droit « voir le solde attendu », ni le solde attendu ni le bénéfice du jour
  // (presque égal au solde attendu) tant que la caisse du jour est ouverte.
  const blind = ds.status === 'open' && !can('cash.expected');
  return (
    <div className="stack" data-testid="dashboard">
      {alerts.length > 0 && <div className="alerts">{alerts}</div>}
      <div className="kpis">
        {can(perm('cash', 'view')) && <a className="kpi kpi-link" href="#/caisse-du-jour"><span>{blind ? 'Solde attendu en caisse' : 'Dans la caisse maintenant (théorique)'}</span><strong data-testid="d-cash">{blind ? 'après la clôture' : money(ds.theoretical, cur)}</strong><small className="muted">{ds.status === 'closed' ? 'caisse clôturée' : 'caisse ouverte'}</small></a>}
        {ds.unpaid.length > 0 && <a className="kpi kpi-link kpi-bad" href={`#/ventes?statut=non-payees&jour=${today}`} data-testid="d-unpaid"><span>Reste à encaisser aujourd’hui</span><strong>{money(ds.unpaidTotal, cur)}</strong><small className="muted">{ds.unpaid.length} vente{ds.unpaid.length > 1 ? 's' : ''} non payée{ds.unpaid.length > 1 ? 's' : ''}</small></a>}
        {can(perm('payouts', 'view')) && <a className="kpi kpi-link" href="#/versements"><span>{ws.remaining >= 0 ? 'Reste à verser cette semaine' : 'Trop versé cette semaine'}</span><strong data-testid="d-remaining">{money(Math.abs(ws.remaining), cur)}</strong><small className="muted">déjà versé {money(ws.paid, cur)}</small></a>}
      </div>
      {todayRep && (
        <div className="kpis" data-testid="d-today">
          <a className="kpi kpi-link" href={`#/ventes?jour=${today}`}><span>Ventes commandées aujourd’hui</span><strong data-testid="d-ordered">{money(todayRep.ordered, cur)}</strong><small className="muted">{todayRep.recap.count} vente{todayRep.recap.count > 1 ? 's' : ''}</small></a>
          <div className="kpi"><span>Encaissé aujourd’hui</span><strong data-testid="d-cashed">{money(todayRep.cashed, cur)}</strong></div>
          {dayProfit && !blind && <div className="kpi" title="Ventes encaissées et recettes, moins les charges du jour et la part des charges de la semaine et du mois."><span>Bénéfice du jour (provisoire)</span><strong data-testid="d-day-profit">{money(todayRep.result, cur)}</strong><small className="muted">change jusqu’à la fin de la semaine et du mois</small></div>}
        </div>
      )}
      {rep && <PeriodPicker p={p} kinds={['day', 'week', 'month', 'year']} />}
      {rep && <ReportBody rep={rep} cur={cur} compact />}
      {can(perm('reports', 'view')) && <div><a className="link" href="#/rapports">Voir le rapport détaillé</a></div>}
    </div>
  );
}
