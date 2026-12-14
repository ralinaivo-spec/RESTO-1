// Rapports financiers : jour, semaine (lundi → dimanche), mois, année. PDF par l'impression, CSV pour Excel.
import { useMemo, useState } from 'react';
import { useCan } from '../lib/auth';
import { useTable } from '../lib/db';
import { money } from '../lib/format';
import { toCsv } from '../lib/csv';
import { perm } from '../lib/permissions';
import { summaryDoc } from '../lib/print';
import { REVENUE_BASIS, buildReport, reportRows, type Report } from '../lib/reports';

const REVENUE_LABEL = REVENUE_BASIS === 'cashed' ? 'Chiffre d’affaires (encaissé)' : 'Chiffre d’affaires (commandes)';
import type { Closing, Payout, Contribution } from '../lib/cash';
import type { Expense } from '../lib/expenses';
import type { Sale } from '../lib/sales';
import { useCompany, type Company } from '../lib/settings';
import { BarChart, HBars } from '../ui/charts';
import { Icon } from '../ui/icons';
import { Card, download } from '../ui/kit';
import { PeriodPicker, usePeriod } from '../ui/period';
import { PrintDialog } from '../ui/print';
import { a4Table, arA4, h, printA4 } from '../lib/a4';
import { MenuMarginCard } from './MenuMargin';

export function useReportData() {
  const sales = useTable<Sale>('sales');
  const expenses = useTable<Expense>('expenses');
  const payouts = useTable<Payout>('payouts');
  const closings = useTable<Closing>('closings');
  const contributions = useTable<Contribution>('contributions');
  return { sales, expenses, payouts, closings, contributions };
}
const signed = (n: number, cur: string) => (n > 0 ? '+' : '') + money(n, cur);

export function ReportsPage() {
  const c = useCompany();
  const can = useCan();
  const d = useReportData();
  const p = usePeriod('week');
  const rep = useMemo(() => buildReport(p.range, d), [p.range.from, p.range.to, d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  const [ticket, setTicket] = useState(false);
  const cur = c.currency;
  const title = `Rapport · ${p.label}`;
  return (
    <div className="page report">
      <header className="page-head"><h1>Rapports</h1><p className="muted">Ventes, charges, bénéfice et trésorerie pour la période choisie.</p></header>
      <div className="row-between">
        <PeriodPicker p={p} kinds={['day', 'week', 'month', 'year', 'free']} />
        <div className="row-wrap no-print">
          {can(perm('reports', 'print')) && <button className="btn btn-ghost" onClick={() => printReportA4(c, rep, p.label)}><Icon name="printer" /> Imprimer A4 / PDF</button>}
          {can(perm('reports', 'print')) && <button className="btn btn-ghost" onClick={() => setTicket(true)}><Icon name="receipt" /> Ticket résumé</button>}
          {can(perm('reports', 'export')) && <button className="btn btn-ghost" onClick={() => download(toCsv(reportRows(rep, p.label)), `rapport-${p.range.from}_${p.range.to}.csv`)}><Icon name="download" /> Exporter (CSV)</button>}
        </div>
      </div>
      <h2 className="print-only">{c.name} · {title}</h2>
      <ReportBody rep={rep} cur={cur} />
      {can('finance.margin') && <MenuMarginCard data={d} range={p.range} label={p.label} />}
      {ticket && <PrintDialog title="Imprimer le résumé" docs={[{ key: 'r', label: 'Résumé', build: () => reportDoc(c, rep, p.label) }]} onClose={() => setTicket(false)} />}
    </div>
  );
}

export function reportDoc(c: Company, rep: Report, label: string) {
  const cur = c.currency;
  return summaryDoc(c, 'RAPPORT', label, [
    { title: 'Ventes', rows: [['Ventes commandées', money(rep.ordered, cur)], ['Encaissé', money(rep.cashed, cur)], ['Reste à encaisser', money(rep.toCollect, cur)]] },
    { title: 'Résultat', rows: [[REVENUE_LABEL, money(rep.revenue, cur)], ['Recettes diverses', money(rep.expenses.income, cur)], ['Charges imputées', money(-rep.expenses.imputed, cur)], [rep.result >= 0 ? 'BÉNÉFICE' : 'PERTE', money(rep.result, cur)]] },
    { title: 'Caisse', rows: [['Dépenses payées par la caisse', money(rep.expenses.byCash, cur)], ['Dépenses payées par l’Administrateur', money(rep.expenses.byAdmin, cur)], ['Versements', money(rep.payouts, cur)], ['Apports du propriétaire', money(rep.contributions, cur)], ['Net reçu par le propriétaire', money(rep.netToOwner, cur)], ['Écarts de caisse', money(rep.gaps, cur)]] },
    { title: 'Charges par catégorie', rows: rep.chargesByCategory.map((x) => [x.name, money(x.total, cur)]) },
    { title: 'Menus les plus vendus', rows: rep.recap.byItem.slice(0, 10).map((i) => [`${i.qty} x ${i.name}`, money(i.total, cur)]) },
  ]);
}

export function ReportBody({ rep, cur, compact }: { rep: Report; cur: string; compact?: boolean }) {
  const r = rep.recap;
  return (
    <>
      <div className="kpis" data-testid="report-kpis">
        <div className="kpi"><span>{REVENUE_LABEL}</span><strong data-testid="r-sales">{money(rep.revenue, cur)}</strong><small className="muted">{r.count} vente{r.count > 1 ? 's' : ''} · montant moyen par vente {money(r.average, cur)}</small></div>
        <div className="kpi"><span>Charges de la période</span><strong data-testid="r-charges">{money(rep.expenses.imputed, cur)}</strong><small className="muted">part des achats de la semaine et des charges du mois incluse</small></div>
        <div className={`kpi ${rep.result >= 0 ? 'kpi-ok' : 'kpi-bad'}`}><span>{rep.result >= 0 ? 'Bénéfice' : 'Perte'}</span><strong data-testid="r-result">{money(rep.result, cur)}</strong><small className="muted">ventes + recettes − charges</small></div>
        <div className="kpi"><span>Versements</span><strong>{money(rep.payouts, cur)}</strong><small className="muted">{r.cancelledCount} vente{r.cancelledCount > 1 ? 's' : ''} annulée{r.cancelledCount > 1 ? 's' : ''}</small></div>
      </div>
      <div className="kpis kpis-pay" data-testid="report-pay">
        <div className="kpi"><span>Ventes commandées</span><strong data-testid="r-ordered">{money(rep.ordered, cur)}</strong><small className="muted">{r.count} vente{r.count > 1 ? 's' : ''}, payées ou non</small></div>
        <div className="kpi kpi-ok"><span>Encaissé</span><strong data-testid="r-cashed">{money(rep.cashed, cur)}</strong><small className="muted">{rep.cashedCount} vente{rep.cashedCount > 1 ? 's' : ''} payée{rep.cashedCount > 1 ? 's' : ''}</small></div>
        <a className={`kpi kpi-link ${rep.toCollect ? 'kpi-bad' : ''}`} href={`#/ventes?statut=non-payees&jour=${rep.range.to}`}><span>Reste à encaisser</span><strong data-testid="r-tocollect">{money(rep.toCollect, cur)}</strong><small className="muted">{rep.toCollectCount} vente{rep.toCollectCount > 1 ? 's' : ''} non payée{rep.toCollectCount > 1 ? 's' : ''}</small></a>
      </div>
      <Card title={rep.series.length > 31 || rep.series[0]?.key.length === 7 ? 'Ventes et charges par mois' : 'Ventes et charges par jour'} icon="chart">
        <BarChart title="Ventes et charges imputées" currency={cur}
          series={[{ name: 'Ventes', color: 'var(--series-1)' }, { name: 'Charges imputées', color: 'var(--series-2)' }]}
          data={rep.series.map((b) => ({ label: b.label, values: [b.sales, b.charges] }))} />
      </Card>
      {!compact && (
        <div className="grid2">
          <Card title="Compte de résultat">
            <div className="cash-table">
              <div className="ct-row"><span>{REVENUE_LABEL}</span><strong className="num">{money(rep.revenue, cur)}</strong></div>
              <div className="ct-row"><span>Recettes diverses</span><strong className="num">{signed(rep.expenses.income, cur)}</strong></div>
              {rep.chargesByCategory.map((x) => <div key={x.name} className="ct-row"><span>{x.name}</span><strong className="num neg">{signed(-x.total, cur)}</strong></div>)}
              {rep.periodShares.length > 0 && <div className="period-shares" data-testid="r-period-shares">
                <div className="small muted">Dont charges de la semaine ou du mois : part de la période, au prorata des ventes encaissées de chaque jour (semaine = lundi → dimanche de la semaine de l’achat) :</div>
                {rep.periodShares.map((x) => <div key={x.id} className="ct-row small" data-testid="r-period-share"><span>{x.label} : {x.text}</span><span className="num">{money(x.total, cur)} au total</span></div>)}
              </div>}
              <div className={`ct-row ct-total ${rep.result >= 0 ? 'ct-ok' : 'ct-bad'}`}><span>{rep.result >= 0 ? 'Bénéfice' : 'Perte'}</span><strong className="num">{money(rep.result, cur)}</strong></div>
            </div>
          </Card>
          <Card title="Argent de la caisse">
            <div className="cash-table">
              <div className="ct-row"><span>Ventes encaissées</span><strong className="num">{signed(rep.cashed, cur)}</strong></div>
              <div className="ct-row"><span>Recettes mises en caisse</span><strong className="num">{signed(rep.expenses.incomeCash, cur)}</strong></div>
              <div className="ct-row"><span>Dépenses payées par la caisse</span><strong className="num neg">{signed(-rep.expenses.byCash, cur)}</strong></div>
              {rep.expenses.byAdmin !== 0 && <div className="ct-row"><span>Dépenses payées par l’Administrateur (argent remis par la Gérante)</span><strong className="num neg">{signed(-rep.expenses.byAdmin, cur)}</strong></div>}
              <div className="ct-row"><span>Versements au propriétaire</span><strong className="num neg">{signed(-rep.payouts, cur)}</strong></div>
              <div className="ct-row"><span>Apports du propriétaire</span><strong className="num" data-testid="r-contributions">{signed(rep.contributions, cur)}</strong></div>
              <div className="ct-row ct-total"><span>Reste dans la caisse sur la période</span><strong className="num">{signed(rep.cashFlow, cur)}</strong></div>
              <div className="ct-row"><span className="small muted">Net reçu par le propriétaire (versements − apports, hors bénéfice)</span><span className="num small" data-testid="r-net-owner">{money(rep.netToOwner, cur)}</span></div>
              <div className="ct-row"><span className="small muted">Payé directement par le propriétaire (hors caisse)</span><span className="num small">{money(rep.expenses.byOwner, cur)}</span></div>
              {rep.closedDays > 0 && <div className="ct-row"><span className="small muted">Écarts de caisse ({rep.closedDays} clôture{rep.closedDays > 1 ? 's' : ''})</span><span className="num small">{signed(rep.gaps, cur)}</span></div>}
            </div>
          </Card>
          <Card title="Menus les plus vendus">
            {r.byItem.length ? <HBars title="Menus les plus vendus" color="var(--series-1)" currency={cur} rows={r.byItem.slice(0, 8).map((i) => ({ label: i.name, sub: `× ${i.qty}`, value: i.total }))} /> : <div className="empty">Aucune vente.</div>}
          </Card>
          <Card title="Ventes par type et par vendeur">
            <div className="table-wrap"><table className="t" data-testid="r-types">
              <thead><tr><th>Type</th><th className="r">Qté</th><th className="r">Montant</th></tr></thead>
              <tbody>{r.byType.map((t) => <tr key={t.name}><td>{t.name}</td><td className="r num">{t.qty}</td><td className="r num">{money(t.total, cur)}</td></tr>)}</tbody>
            </table></div>
            <div className="table-wrap"><table className="t">
              <thead><tr><th>Vendeur</th><th className="r">Ventes</th><th className="r">Montant</th></tr></thead>
              <tbody>{r.bySeller.map((s) => <tr key={s.name}><td>{s.name}</td><td className="r num">{s.count}</td><td className="r num">{money(s.total, cur)}</td></tr>)}</tbody>
            </table></div>
          </Card>
        </div>
      )}
    </>
  );
}

/** Rapport au format A4 (en-tête du restaurant, chiffres clés, tableaux), comme TSENA-1. */
export function printReportA4(c: Company, rep: Report, label: string) {
  const cur = c.currency;
  const A = (n: number) => arA4(n, cur);
  const kpi = (l: string, v: number, strong = false) => `<div class="kpi${strong ? ' strong' : ''}"><span>${h(l)}</span><b>${A(v)}</b></div>`;
  const body = `<div class="kpis">${kpi(REVENUE_LABEL, rep.revenue)}${kpi('Charges de la période', rep.expenses.imputed)}${kpi(rep.result >= 0 ? 'Bénéfice' : 'Perte', rep.result, true)}${kpi('Versements', rep.payouts)}</div>`
    + a4Table({ title: 'Ventes de la période', head: ['', 'Valeur'], num: [1], rows: [['Ventes commandées', A(rep.ordered)], ['Encaissé', A(rep.cashed)], ['Reste à encaisser', A(rep.toCollect)], ['Nombre de ventes', String(rep.recap.count)], ['Montant moyen par vente', A(rep.recap.average)]] })
    + a4Table({ title: 'Compte de résultat', head: ['', 'Montant'], num: [1], rows: [[REVENUE_LABEL, A(rep.revenue)], ['Recettes diverses', A(rep.expenses.income)], ['Charges imputées', A(-rep.expenses.imputed)]], foot: [rep.result >= 0 ? 'Bénéfice' : 'Perte', A(rep.result)] })
    + a4Table({ title: 'Caisse', head: ['', 'Montant'], num: [1], rows: [['Dépenses payées par la caisse', A(rep.expenses.byCash)], ['Versements', A(rep.payouts)], ['Apports du propriétaire', A(rep.contributions)], ['Net reçu par le propriétaire', A(rep.netToOwner)], ['Écarts de caisse', A(rep.gaps)], ['Journées clôturées', `${rep.closedDays} / ${rep.days}`]] })
    + (rep.periodShares.length ? a4Table({ title: 'Charges de la semaine ou du mois : part de la période', head: ['Achat', 'Total', 'Part de la période'], num: [1, 2], rows: rep.periodShares.map((x) => [h(x.label), A(x.total), h(x.text)]) }) : '')
    + (rep.chargesByCategory.length ? a4Table({ title: 'Charges par catégorie', head: ['Catégorie', 'Montant'], num: [1], rows: rep.chargesByCategory.map((x) => [h(x.name), A(x.total)]), foot: ['Total', A(rep.chargesByCategory.reduce((s, x) => s + x.total, 0))] }) : '')
    + (rep.recap.byItem.length ? a4Table({ title: 'Menus vendus', head: ['Menu', 'Quantité', 'Montant'], num: [1, 2], rows: rep.recap.byItem.map((i) => [h(i.name), i.qty, A(i.total)]) }) : '')
    + a4Table({ title: rep.series[0]?.key.length === 7 ? 'Par mois' : 'Par jour', head: ['Période', REVENUE_BASIS === 'cashed' ? 'Encaissé' : 'Ventes', 'Charges imputées'], num: [1, 2], rows: rep.series.map((b) => [h(b.label), A(b.sales), A(b.charges)]) });
  printA4('Rapport', label, body);
}
