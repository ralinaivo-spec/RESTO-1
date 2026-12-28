// Résultat par menu : marge de chaque plat sur la période (ventes encaissées − achats directs − part des achats répartis).
// Utilisé dans Rapports et dans Ventes › Récapitulatif. Lecture seule : rien n'est modifié ici.
import { useMemo, useState } from 'react';
import { useCan } from '../lib/auth';
import { toCsv } from '../lib/csv';
import { frDate, money } from '../lib/format';
import { PROFIT_LABELS } from '../lib/cash';
import { menuMargin, marginRows, type MarginPart, type MarginRow, type MenuMargin } from '../lib/margin';
import { amountOnly } from '../lib/expenses';
import { perm } from '../lib/permissions';
import type { ReportData } from '../lib/reports';
import { useCompany } from '../lib/settings';
import { writeXlsx, downloadBlob } from '../lib/xlsx';
import { a4Table, arA4, h, printA4 } from '../lib/a4';
import { Icon } from '../ui/icons';
import { ProfitLines } from '../ui/profit';
import { Card, Notice, Segmented, Sheet, download, toast } from '../ui/kit';

const IMP = { day: 'du jour', week: 'de la semaine', month: 'du mois' } as const;
const pctTxt = (p: number | null) => (p == null ? '—' : `${String(p).replace('.', ',')} %`);
const fr = (d: string) => frDate(d + 'T12:00:00');

interface DetailItem { key: string; title: string; sub?: string; amount: number }
interface Detail { title: string; intro?: string; items: DetailItem[]; totalLabel: string; total: number }

const partItem = (p: MarginPart, i: number): DetailItem => ({
  key: p.expenseId + i,
  title: `${p.categoryName}${p.description ? ' · ' + p.description : ''}${p.imputation !== 'day' ? `${amountOnly(p) ? '' : ` ${String(p.qty).replace('.', ',')} ${p.unit}`} (${p.imputation === 'week' ? 'semaine' : 'mois'})` : ''}`,
  sub: `${fr(p.date)} ${p.time} · ${p.destName} · achat ${IMP[p.imputation]} de ${money(p.total, 'Ar')}${p.periodShare ? ` · part de la période : ${p.periodShare}` : p.imputed !== p.total ? ` (part de la période : ${money(p.imputed, 'Ar')})` : ''} · ${p.basis}`,
  amount: p.share,
});

export function MenuMarginCard({ data, range, label }: { data: ReportData; range: { from: string; to: string }; label: string }) {
  const c = useCompany();
  const can = useCan();
  const cur = c.currency;
  const m = useMemo(() => menuMargin(range, data), [range.from, range.to, data.sales, data.expenses, data.closings, data.payouts, data.contributions]);
  const [sort, setSort] = useState<'type' | 'margin'>('type');
  const [detail, setDetail] = useState<Detail | null>(null);

  const openRow = (x: MarginRow, what: 'sales' | 'direct' | 'shared' | 'margin') => {
    if (what === 'sales') setDetail({ title: `Ventes · ${x.name}`, intro: 'Ventes encaissées de ce plat sur la période (tickets payés, comptés au jour de la commande).', totalLabel: 'Total des ventes', total: x.sales,
      items: x.tickets.map((t) => ({ key: t.saleId, title: `Ticket ${t.number}`, sub: `${fr(t.date)} · ${t.qty} × ${x.name}`, amount: t.amount })) });
    if (what === 'direct') setDetail({ title: `Achats directs · ${x.name}`, intro: 'Achats saisis avec ce plat comme destination : ils sont déduits des ventes de ce plat seulement.', totalLabel: 'Total des achats directs', total: x.direct, items: x.directParts.map(partItem) });
    if (what === 'shared') setDetail({ title: `Part des achats répartis · ${x.name}`, intro: 'Achats d’un type de menu ou généraux, partagés au prorata des ventes. Seule la part qui revient à la période compte.', totalLabel: 'Total de la part répartie', total: x.shared, items: x.sharedParts.map(partItem) });
    if (what === 'margin') setDetail({ title: `Marge · ${x.name}`, totalLabel: 'Marge', total: x.margin, items: [
      { key: 's', title: 'Ventes encaissées', sub: `${x.qty} vendu${x.qty > 1 ? 's' : ''}`, amount: x.sales },
      { key: 'd', title: '− Achats directs', amount: -x.direct },
      { key: 'p', title: '− Part des achats répartis', amount: -x.shared },
      { key: 'r', title: 'Marge en % des ventes', sub: pctTxt(x.pct), amount: x.margin },
    ] });
  };
  const openUnalloc = () => setDetail({ title: 'Charges non réparties', intro: 'Charges d’un plat, d’un type ou de la période sans aucune vente : elles ne peuvent être réparties, mais restent comptées dans le bénéfice.', totalLabel: 'Total non réparti', total: m.unallocated, items: m.unallocParts.map(partItem) });
  const openIncome = () => setDetail({ title: 'Recettes diverses (hors menu)', intro: 'Vraies recettes hors menu (bouteilles vides, sacs…), comptées dans le bénéfice mais pas dans un plat.', totalLabel: 'Total des recettes diverses', total: m.income,
    items: m.incomeList.map((e) => ({ key: e.id, title: `${e.categoryName}${e.description ? ' · ' + e.description : ''}`, sub: `${fr(e.date)} ${e.time}${e.cancelOf ? ' · annulation' : ''}`, amount: e.total })) });

  const Num = ({ v, onClick, testid, neg }: { v: number; onClick?: () => void; testid: string; neg?: boolean }) =>
    onClick ? <button type="button" className={`mm-cell num ${neg && v ? 'neg' : ''} ${v < 0 && !neg ? 'neg' : ''}`} data-testid={testid} onClick={onClick}>{neg && v ? '−' : ''}{money(v, cur)}</button>
      : <span className="num" data-testid={testid}>{money(v, cur)}</span>;
  const row = (x: MarginRow) => (
    <tr key={x.itemId} data-testid="mm-row" data-name={x.name}>
      <td>{x.name}{sort === 'margin' && <div className="small muted">{x.typeName}</div>}</td>
      <td className="r num">{x.qty}</td>
      <td className="r"><Num v={x.sales} testid="mm-sales" onClick={() => openRow(x, 'sales')} /></td>
      <td className="r"><Num v={x.direct} neg testid="mm-direct" onClick={() => openRow(x, 'direct')} /></td>
      <td className="r"><Num v={x.shared} neg testid="mm-shared" onClick={() => openRow(x, 'shared')} /></td>
      <td className="r"><button type="button" className={`mm-cell num strong ${x.margin < 0 ? 'neg' : ''}`} data-testid="mm-margin" onClick={() => openRow(x, 'margin')}>{money(x.margin, cur)}</button></td>
      <td className={`r num ${x.margin < 0 ? 'neg' : ''}`} data-testid="mm-pct">{pctTxt(x.pct)}</td>
    </tr>
  );
  const sub = (t: MenuMargin['types'][number]) => (
    <tr key={'st' + t.typeId} className="mm-sub" data-testid="mm-subtotal" data-name={t.typeName}>
      <td>Sous-total {t.typeName}</td><td className="r num">{t.qty}</td><td className="r num">{money(t.sales, cur)}</td><td className="r num">{t.direct ? '−' : ''}{money(t.direct, cur)}</td>
      <td className="r num">{t.shared ? '−' : ''}{money(t.shared, cur)}</td><td className={`r num ${t.margin < 0 ? 'neg' : ''}`}>{money(t.margin, cur)}</td><td className="r num">{pctTxt(t.pct)}</td>
    </tr>
  );
  const flat = [...m.rows].sort((a, b) => b.margin - a.margin || a.name.localeCompare(b.name, 'fr'));
  const file = `resultat-par-menu-${range.from}_${range.to}`;

  return (
    <Card title="Résultat par menu" icon="chart">
      <div className="mm" data-testid="menu-margin">
        <p className="small muted">Marge de chaque plat : ventes encaissées − achats directs du plat − part des achats de son type et des achats généraux (au prorata des ventes). Les versements et apports du propriétaire ne sont jamais des charges.</p>
        <div className="row-between no-print">
          <Segmented label="Tri" value={sort} onChange={setSort} options={[{ value: 'type', label: 'Par type' }, { value: 'margin', label: 'Par marge' }]} />
          <div className="row-wrap">
            {can(perm('reports', 'print')) && <button type="button" className="btn btn-ghost btn-sm" data-testid="mm-print" onClick={() => printMarginA4(m, label, cur)}><Icon name="printer" /> Imprimer ce tableau (A4 / PDF)</button>}
            {can(perm('reports', 'export')) && <button type="button" className="btn btn-ghost btn-sm" data-testid="mm-xlsx" onClick={async () => { downloadBlob(await writeXlsx([marginSheet(m, label)]), file + '.xlsx'); toast('Fichier Excel créé'); }}><Icon name="download" /> Tableau Excel</button>}
            {can(perm('reports', 'export')) && <button type="button" className="btn btn-ghost btn-sm" data-testid="mm-csv" onClick={() => download(toCsv(marginRows(m, label)), file + '.csv')}><Icon name="download" /> Tableau CSV</button>}
          </div>
        </div>
        {m.rows.length === 0 ? <div className="empty" data-testid="mm-empty">Aucune vente encaissée sur la période.</div> : (
          <div className="table-wrap"><table className="t mm-table" data-testid="mm-table">
            <thead><tr><th>Plat</th><th className="r">Qté</th><th className="r">Ventes</th><th className="r">Achats directs</th><th className="r">Part répartie</th><th className="r">Marge</th><th className="r">%</th></tr></thead>
            <tbody>
              {sort === 'type' ? m.types.flatMap((t) => [<tr key={'t' + t.typeId} className="mm-type"><td colSpan={7}>{t.typeName}</td></tr>, ...t.rows.map(row), sub(t)]) : flat.map(row)}
            </tbody>
            <tfoot>
              <tr className="mm-total"><td>Total des plats</td><td className="r num">{m.total.qty}</td><td className="r num" data-testid="mm-total-sales">{money(m.total.sales, cur)}</td><td className="r num">{m.total.direct ? '−' : ''}{money(m.total.direct, cur)}</td><td className="r num">{m.total.shared ? '−' : ''}{money(m.total.shared, cur)}</td><td className="r num" data-testid="mm-total-margin">{money(m.total.margin, cur)}</td><td className="r num">{pctTxt(m.total.pct)}</td></tr>
            </tfoot>
          </table></div>
        )}
        <div className="cash-table mm-end">
          <div className="ct-row"><span>Total des marges des plats</span><strong className="num">{money(m.total.margin, cur)}</strong></div>
          <button type="button" className="ct-row ct-click" data-testid="mm-income" onClick={openIncome}><span>+ Recettes diverses (hors menu)</span><strong className="num">{money(m.income, cur)}<span className="ct-go" aria-hidden="true">›</span></strong></button>
          <button type="button" className={`ct-row ct-click ${m.unallocated ? 'ct-warn' : ''}`} data-testid="mm-unallocated" onClick={openUnalloc}><span>− Charges non réparties{m.unallocParts.length ? ` (${m.unallocParts.length})` : ''}</span><strong className="num">{m.unallocated ? '−' : ''}{money(m.unallocated, cur)}<span className="ct-go" aria-hidden="true">›</span></strong></button>
          {m.salesAdjust !== 0 && <div className="ct-row"><span>Ajustement des ventes</span><strong className="num">{money(m.salesAdjust, cur)}</strong></div>}
          <ProfitLines x={{ result: m.entered, gaps: m.gaps, realResult: m.result, closedDays: m.closedDays }} cur={cur} testid="mm-profit" gapsLabel={PROFIT_LABELS.unshared} />
        </div>
        {m.provisional && <Notice kind="info"><span data-testid="mm-provisional">Parts <strong>provisoires</strong> : la semaine (ou le mois) d’un achat n’est pas terminée. La part d’un jour change avec les ventes et achats suivants ; elle devient définitive après le dimanche (ou la fin du mois).</span></Notice>}
        {m.ok ? <Notice kind="ok"><span data-testid="mm-check">Contrôle automatique : le total est égal au bénéfice réel des Rapports ({money(m.reportResult, cur)}).</span></Notice>
          : <Notice kind="error"><span data-testid="mm-check">Écart de {money(m.result - m.reportResult, cur)} avec le bénéfice réel des Rapports ({money(m.reportResult, cur)}). Signalez-le.</span></Notice>}
      </div>
      {detail && (
        <Sheet title={detail.title} onClose={() => setDetail(null)}>
          <div className="cash-detail" data-testid="mm-detail">
            {detail.intro && <p className="small muted">{detail.intro}</p>}
            {detail.items.length === 0 ? <p className="cd-empty" data-testid="mm-detail-empty">Aucun montant</p> : (
              <div className="list cd-list">{detail.items.map((x) => (
                <div key={x.key} className="list-item cd-item" data-testid="mm-detail-item"><div className="li-main"><div className="li-title">{x.title}</div>{x.sub && <div className="li-sub">{x.sub}</div>}</div><strong className={`num ${x.amount < 0 ? 'neg' : ''}`}>{money(x.amount, cur)}</strong></div>
              ))}</div>
            )}
            <div className="ct-row ct-total cd-total" data-testid="mm-detail-total"><span>{detail.totalLabel}</span><strong className="num">{money(detail.total, cur)}</strong></div>
            <div className="row-end"><button type="button" className="btn btn-ghost" onClick={() => setDetail(null)}>Fermer</button></div>
          </div>
        </Sheet>
      )}
    </Card>
  );
}

function marginSheet(m: MenuMargin, label: string) {
  const rows = marginRows(m, label);
  const N = { number: true, width: 14 };
  return { name: 'Résultat par menu', columns: [{ header: 'Type', width: 18 }, { header: 'Plat', width: 26 }, { header: 'Quantité', ...N }, { header: 'Ventes', ...N }, { header: 'Achats directs', ...N }, { header: 'Part répartie', ...N }, { header: 'Marge', ...N }, { header: 'Marge %', ...N }], rows: rows.slice(4) as any };
}

export function printMarginA4(m: MenuMargin, label: string, cur: string) {
  const A = (n: number) => arA4(n, cur);
  const p = (x: number | null) => (x == null ? '—' : `${String(x).replace('.', ',')}&nbsp;%`);
  const rows: (string | number)[][] = [];
  for (const t of m.types) {
    rows.push([`<b>${h(t.typeName)}</b>`, '', '', '', '', '', '']);
    for (const x of t.rows) rows.push([h(x.name), x.qty, A(x.sales), A(-x.direct), A(-x.shared), A(x.margin), p(x.pct)]);
    rows.push([`<i>Sous-total ${h(t.typeName)}</i>`, t.qty, A(t.sales), A(-t.direct), A(-t.shared), `<b>${A(t.margin)}</b>`, p(t.pct)]);
  }
  const body = a4Table({ title: 'Marge par plat', head: ['Plat', 'Qté', 'Ventes', 'Achats directs', 'Part répartie', 'Marge', '%'], num: [1, 2, 3, 4, 5, 6], rows,
    foot: ['Total des plats', m.total.qty, A(m.total.sales), A(-m.total.direct), A(-m.total.shared), A(m.total.margin), p(m.total.pct)] })
    + a4Table({ title: 'Du résultat des plats au bénéfice', head: ['', 'Montant'], num: [1], rows: [['Total des marges des plats', A(m.total.margin)], ['+ Recettes diverses (hors menu)', A(m.income)], ['− Charges non réparties', A(-m.unallocated)], ...(m.salesAdjust ? [['Ajustement des ventes', A(m.salesAdjust)]] : []), [PROFIT_LABELS.entered, A(m.entered)], [PROFIT_LABELS.unshared, (m.gaps > 0 ? '+' : '') + A(m.gaps)]], foot: [PROFIT_LABELS.real, A(m.result)] })
    + `<p class="muted">${m.ok ? 'Contrôle : égal au bénéfice réel des Rapports.' : 'ATTENTION : écart avec le bénéfice réel des Rapports.'} Achat d’un plat : déduit de ce plat ; achat d’un type : réparti entre ses plats au prorata des ventes ; achat général : réparti entre tous les plats au prorata des ventes de sa période d’imputation.</p>`
    + (m.unallocParts.length ? a4Table({ title: 'Charges non réparties', head: ['Date', 'Achat', 'Destination', 'Raison', 'Montant'], num: [4], rows: m.unallocParts.map((x) => [fr(x.date), h(x.categoryName + (x.description ? ' · ' + x.description : '')), h(x.destName), h(x.basis), A(x.share)]) }) : '');
  printA4('Résultat par menu', label, body);
}
