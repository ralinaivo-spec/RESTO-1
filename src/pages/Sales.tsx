// Ventes : historique d'un jour, détail d'un ticket (réimpression, annulation autorisée) et récapitulatif
// en direct (par menu, par type, par vendeur, par heure).
import { idsOf } from '../lib/userMergePlan';
import { useEffect, useMemo, useState } from 'react';
import { useCan, useCurrentUser } from '../lib/auth';
import { get, useTable } from '../lib/db';
import { frDate, money, ymd } from '../lib/format';
import { addDays } from '../lib/period';
import { toCsv } from '../lib/csv';
import { perm } from '../lib/permissions';
import { dtFr, saleTicketDoc, summaryDoc } from '../lib/print';
import { MenuMarginCard } from './MenuMargin';
import { useReportData } from './Reports';
import { PeriodPicker, usePeriod } from '../ui/period';
import { canAuthorizeCancel, cancelMap, cancelSale, cashDateOf, findByNumber, isDayClosed, isPaid, markPaid, prefixOf, recap, visibleSales, type PayFilter, type Sale } from '../lib/sales';
import { MoneyField } from './Menus';
import { ReopenSheet } from './Cash';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, PasswordInput, Select, Sheet, TextInput, download, toast, useAction } from '../ui/kit';
import { PrintDialog, TicketView } from '../ui/print';

const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const QUICK = [1000, 2000, 5000, 10000, 20000, 50000];
/** Paramètres de l'adresse : #/ventes?statut=non-payees&jour=2026-12-11&ticket=C1-000245 */
function hashParams() { const q = location.hash.split('?')[1] ?? ''; return new URLSearchParams(q); }
const STATUT: Record<string, PayFilter> = { 'non-payees': 'unpaid', payees: 'paid', toutes: 'all' };

export function SalesPage() {
  const c = useCompany();
  const can = useCan();
  const me = useCurrentUser();
  const all = useTable<Sale>('sales');
  useTable('closings');
  const [tab, setTab] = useState<'list' | 'recap'>('list');
  const init = useMemo(hashParams, []);
  const [date, setDate] = useState(/^\d{4}-\d{2}-\d{2}$/.test(init.get('jour') ?? '') ? init.get('jour')! : ymd());
  const [pf, setPf] = useState<PayFilter>(STATUT[init.get('statut') ?? ''] ?? 'all');
  const [paying, setPaying] = useState<Sale | null>(null);
  const canPay = can('sales.pay');
  const [seller, setSeller] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Sale | null>(null);
  const [print, setPrint] = useState(false);
  const day = useMemo(() => visibleSales(me, all.filter((s) => s.date === date)), [all, date, me]);
  // Comptes en double fusionnés : leurs ventes sont regroupées sous le compte gardé.
  const canon = (id?: string) => { let u = id ? get<any>('users', id) : undefined; for (let i = 0; u?.mergedInto && i < 5; i++) u = get<any>('users', u.mergedInto); return u?.id ?? id ?? ''; };
  const sellers = useMemo(() => [...new Map(day.filter((s) => s.kind === 'sale').map((s) => [canon(s.sellerId), get<any>('users', canon(s.sellerId))?.fullName ?? s.sellerName ?? '—'])).entries()], [day]);
  const scoped = seller ? day.filter((s) => canon(s.sellerId) === seller || (s.kind === 'cancel' && day.some((o) => o.id === s.cancelOf && canon(o.sellerId) === seller))) : day;
  const cancels = cancelMap(all);
  const mineAll = useMemo(() => visibleSales(me, all), [all, me]);
  // Ticket demandé dans l'adresse (depuis la caisse du jour ou une notification) : ouvert directement.
  useEffect(() => { const t = init.get('ticket'); if (t) { const f = findByNumber(mineAll, t); if (f.length === 1) setOpen(f[0]); } }, []);
  const valid = scoped.filter((s) => s.kind === 'sale' && !cancels.has(s.id));
  const counts = {
    all: { n: valid.length, t: valid.reduce((a, s) => a + s.total, 0) },
    paid: { n: valid.filter(isPaid).length, t: valid.filter(isPaid).reduce((a, s) => a + s.total, 0) },
    unpaid: { n: valid.filter((s) => !isPaid(s)).length, t: valid.filter((s) => !isPaid(s)).reduce((a, s) => a + s.total, 0) },
  };
  const otherUnpaid = mineAll.filter((s) => s.kind === 'sale' && !isPaid(s) && !cancels.has(s.id) && s.date !== date && s.date >= addDays(date, -7) && s.date <= date);
  const match = (s: Sale) => pf === 'all' || (!cancels.has(s.id) && (pf === 'paid' ? isPaid(s) : !isPaid(s)));
  const list = scoped.filter((s) => s.kind === 'sale' && match(s) && (!q || s.number.toLowerCase().includes(q.toLowerCase()) || s.lines.some((l) => l.name.toLowerCase().includes(q.toLowerCase())))).sort((a, b) => b.at.localeCompare(a.at));
  const r = useMemo(() => recap(scoped), [scoped]);
  const seeAll = !!me && can('sales.all');
  const dayLabel = frDate(date + 'T12:00:00');
  const sellerName = seller ? sellers.find(([id]) => id === seller)?.[1] : '';

  const recapDoc = () => summaryDoc(c, 'RÉCAPITULATIF DES VENTES', dayLabel + (sellerName ? ` · ${sellerName}` : seeAll ? '' : ` · ${me?.fullName}`), [
    { title: 'Résumé', rows: [['Ventes', String(r.count)], ['Ventes commandées', money(r.total, c.currency)], ['Encaissé', money(r.paidTotal, c.currency)], ['Reste à encaisser', `${r.unpaidCount} (${money(r.unpaidTotal, c.currency)})`], ['Montant moyen par vente', money(r.average, c.currency)], ['Annulations', `${r.cancelledCount} (${money(r.cancelledTotal, c.currency)})`]] },
    { title: 'Par type', rows: r.byType.map((t) => [`${t.name} (${t.qty})`, money(t.total, c.currency)]) },
    { title: 'Par menu', rows: r.byItem.map((i) => [`${i.qty} × ${i.name}`, money(i.total, c.currency)]) },
    ...(seeAll && !seller ? [{ title: 'Par vendeur', rows: r.bySeller.map((s) => [`${s.name} (${s.count})`, money(s.total, c.currency)] as [string, string]) }] : []),
  ]);
  const exportCsv = () => {
    const head = ['Date', 'Heure', 'Ticket', 'Vendeur', 'Type', 'Menu', 'Quantité', 'Prix unitaire payé', 'Prix par défaut', 'Montant', 'Statut', 'Payée le', 'Encaissée par', 'Motif annulation', 'Autorisé par'];
    const rows = scoped.filter((s) => s.kind === 'sale').flatMap((s) => s.lines.map((l) => [
      s.date, time(s.at), s.number, s.sellerName ?? '', l.typeName, l.name, l.qty, l.unitPrice, l.defaultPrice ?? l.unitPrice, l.total,
      cancels.has(s.id) ? 'Annulée' : isPaid(s) ? 'Payée' : 'Non payée', isPaid(s) && s.paidAt ? `${s.paidDate ?? s.date} ${time(s.paidAt)}` : isPaid(s) ? `${s.date} ${time(s.at)}` : '', s.paidByName ?? (isPaid(s) ? s.sellerName ?? '' : ''),
      cancels.get(s.id)?.reason ?? '', cancels.get(s.id)?.authorizedByName ?? '',
    ]));
    download(toCsv([head, ...rows]), `ventes-${date}.csv`);
  };

  return (
    <div className="page">
      <header className="page-head row-between">
        <div><h1>Ventes</h1><p className="muted">{seeAll ? 'Toutes les ventes de l’établissement.' : 'Vos ventes.'}</p></div>
        {can(perm('sales', 'add')) && <a className="btn btn-primary" href="#/caisse"><Icon name="plate" /> Nouvelle vente</a>}
      </header>
      <TicketFinder onOpened={(x) => setDate(x.date)} />
      <div className="filters">
        <TextInput label="Jour" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        {seeAll && <Select label="Vendeur" value={seller} onChange={(e) => setSeller(e.target.value)} options={[{ value: '', label: 'Tous' }, ...sellers.map(([id, n]) => ({ value: id, label: n }))]} />}
        {tab === 'list' && <TextInput label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} placeholder="N° de ticket ou menu" />}
      </div>
      <nav className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'list'} className={tab === 'list' ? 'on' : ''} onClick={() => setTab('list')}><Icon name="receipt" size={18} /> Tickets</button>
        <button role="tab" aria-selected={tab === 'recap'} className={tab === 'recap' ? 'on' : ''} onClick={() => setTab('recap')}><Icon name="journal" size={18} /> Récapitulatif</button>
      </nav>
      <div className="pay-filters" role="radiogroup" aria-label="Statut de paiement" data-testid="pay-filters">
        {([['all', 'Toutes'], ['paid', 'Payées'], ['unpaid', 'Non payées']] as [PayFilter, string][]).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={pf === k} data-testid={`pf-${k}`} className={`pay-filter ${k} ${pf === k ? 'on' : ''} ${k === 'unpaid' && !counts.unpaid.n ? 'empty-ok' : ''}`} onClick={() => { setPf(k); setTab('list'); }}>
            <span className="pf-label">{label}</span><span className="pf-count num">{counts[k].n}</span><span className="pf-total num">{money(counts[k].t, c.currency)}</span>
          </button>
        ))}
      </div>
      {otherUnpaid.length > 0 && <Notice kind="warn"><span data-testid="other-unpaid">{otherUnpaid.length} vente{otherUnpaid.length > 1 ? 's' : ''} non payée{otherUnpaid.length > 1 ? 's' : ''} d’autres jours :</span>{' '}
        {[...new Set(otherUnpaid.map((x) => x.date))].sort().map((d) => <button key={d} type="button" className="link inline" onClick={() => { setDate(d); setPf('unpaid'); }}>{frDate(d + 'T12:00:00')} ({otherUnpaid.filter((x) => x.date === d).length})</button>)}</Notice>}
      <div className="kpis">
        <div className="kpi"><span>Encaissé</span><strong data-testid="kpi-total">{money(r.paidTotal, c.currency)}</strong>{r.unpaidCount > 0 && <small className="muted">sur {money(r.total, c.currency)} commandés</small>}</div>
        <div className="kpi"><span>Ventes</span><strong>{r.count}</strong></div>
        <div className="kpi"><span>Montant moyen par vente</span><strong>{money(r.average, c.currency)}</strong></div>
        <div className={`kpi ${r.unpaidCount ? 'kpi-bad' : ''}`}><span>Reste à encaisser</span><strong data-testid="kpi-unpaid">{money(r.unpaidTotal, c.currency)}</strong><small className="muted">{r.unpaidCount} non payée{r.unpaidCount > 1 ? 's' : ''} · {r.cancelledCount} annulation{r.cancelledCount > 1 ? 's' : ''}</small></div>
      </div>

      {tab === 'list' ? (
        <Card>
          <div className="list" data-testid="sales-list">
            {list.length === 0 && <div className="empty">{pf === 'unpaid' ? 'Aucune vente non payée ce jour-là.' : pf === 'paid' ? 'Aucune vente payée ce jour-là.' : `Aucune vente ${q ? 'trouvée' : 'ce jour-là'}.`}</div>}
            {list.map((s) => {
              const k = cancels.get(s.id);
              const unpaid = !k && !isPaid(s);
              return (
                <div key={s.id} className={`list-item sale-row ${k ? 'off' : ''}`} data-testid="sale-row" data-number={s.number}>
                  <button type="button" className="li-open" onClick={() => setOpen(s)} aria-label={`Ticket ${s.number}`}>
                    <div className="li-main"><div className="li-title">{s.number} {payBadge(s, cancels)}</div>
                      <div className="li-sub">Commande {time(s.at)} · {s.sellerName ?? '—'}{s.paidAt && isPaid(s) && !k ? ` · payée ${s.paidDate && s.paidDate !== s.date ? 'le ' + frDate(s.paidDate + 'T12:00:00') + ' à ' : ''}${time(s.paidAt)} par ${s.paidByName ?? '—'}${s.paidDate && s.paidDate !== s.date ? ' (compté le ' + frDate(s.date + 'T12:00:00') + ')' : ''}` : ''}</div>
                      <div className="li-sub">{s.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}{s.priceChanges?.length ? ' · prix modifié' : ''}</div></div>
                    <strong className="num">{money(s.total, c.currency)}</strong>
                  </button>
                  {unpaid && canPay && <button type="button" className="btn btn-primary btn-sm" data-testid="mark-paid" onClick={() => setPaying(s)}>Marquer payée</button>}
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        <div className="stack">
          <div className="row-end">
            {can(perm('sales', 'print')) && <button className="btn btn-ghost" onClick={() => setPrint(true)}><Icon name="printer" /> Imprimer le récapitulatif</button>}
            {can(perm('sales', 'export')) && <button className="btn btn-ghost" onClick={exportCsv}><Icon name="download" /> Exporter (CSV)</button>}
          </div>
          <div className="grid2">
            <RecapTable title="Par menu" head={['Menu', 'Type', 'Qté', 'Montant']} rows={r.byItem.map((i) => [i.name, i.typeName, i.qty, money(i.total, c.currency)])} testid="recap-items" />
            <RecapTable title="Par type de menu" head={['Type', 'Qté', 'Montant']} rows={r.byType.map((t) => [t.name, t.qty, money(t.total, c.currency)])} />
            {seeAll && <RecapTable title="Par vendeur" head={['Vendeur', 'Ventes', 'Montant']} rows={r.bySeller.map((s) => [s.name, s.count, money(s.total, c.currency)])} />}
            <RecapTable title="Par heure" head={['Heure', 'Ventes', 'Montant']} rows={r.byHour.map((h) => [`${String(h.hour).padStart(2, '0')} h`, h.count, money(h.total, c.currency)])} />
          </div>
          {can(perm('reports', 'view')) && <SalesMargin date={date} />}
        </div>
      )}
      {open && <SaleSheet sale={all.find((x) => x.id === open.id) ?? open} cancel={cancels.get(open.id)} onPay={(x) => { setOpen(null); setPaying(x); }} onClose={() => setOpen(null)} />}
      {paying && <PaySheet sale={all.find((x) => x.id === paying.id) ?? paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); setTimeout(() => (document.querySelector('[data-testid="ticket-find"]') as HTMLInputElement | null)?.focus(), 50); }} />}
      {print && <PrintDialog title="Imprimer le récapitulatif" docs={[{ key: 'r', label: 'Récapitulatif', build: recapDoc }]} onClose={() => setPrint(false)} />}
    </div>
  );
}

/** Résultat par menu, consultable depuis le récapitulatif des ventes (jour choisi par défaut, autre période possible). */
function SalesMargin({ date }: { date: string }) {
  const d = useReportData();
  const p = usePeriod('day', date);
  useEffect(() => { p.setDate(date); }, [date]);
  return <div className="stack" data-testid="sales-margin"><PeriodPicker p={p} kinds={['day', 'week', 'month', 'year', 'free']} /><MenuMarginCard data={d} range={p.range} label={p.label} /></div>;
}

function RecapTable({ title, head, rows, testid }: { title: string; head: string[]; rows: (string | number)[][]; testid?: string }) {
  return (
    <Card title={title}>
      {rows.length === 0 ? <div className="empty">Aucune vente.</div> : (
        <div className="table-wrap" data-testid={testid}><table className="t">
          <thead><tr>{head.map((h, i) => <th key={h} className={i >= head.length - 2 && i > 0 ? 'r' : ''}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((row, k) => <tr key={k}>{row.map((v, i) => <td key={i} className={i >= row.length - 2 && i > 0 ? 'r num' : ''}>{v}</td>)}</tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}

/** Tri des tickets trouvés : d'abord ceux à encaisser, puis les plus récents. */
export function rankFound(list: Sale[], cancels: Map<string, Sale>) {
  const todo = (s: Sale) => (!cancels.has(s.id) && !isPaid(s) ? 0 : 1);
  return list.slice().sort((a, b) => todo(a) - todo(b) || b.at.localeCompare(a.at));
}

/**
 * Champ « N° de ticket » (clavier numérique) : la caissière tape le numéro imprimé en grand (ex. 245, sans préfixe
 * ni zéros) puis Entrée ; la vente s'ouvre aussitôt (« Marquer payée »). Plusieurs ventes : la liste est proposée.
 */
export function TicketFinder({ onOpened, compact }: { onOpened?: (s: Sale) => void; compact?: boolean }) {
  const c = useCompany();
  const me = useCurrentUser();
  const all = useTable<Sale>('sales');
  useTable('closings');
  const cancels = cancelMap(all);
  const [txt, setTxt] = useState('');
  const [err, setErr] = useState('');
  const [many, setMany] = useState<Sale[] | null>(null);
  const [open, setOpen] = useState<Sale | null>(null);
  const [paying, setPaying] = useState<Sale | null>(null);
  const focus = () => setTimeout(() => (document.querySelector('[data-testid="ticket-find"]') as HTMLInputElement | null)?.focus(), 60);
  const pick = (x: Sale) => { setMany(null); setOpen(x); onOpened?.(x); };
  // Lettres des appareils vues sur les tickets récents : un appui met « T- » devant le nombre (clavier numérique).
  const letters = useMemo(() => { const since = ymd(new Date(Date.now() - 3 * 86400_000)); return [...new Set(all.filter((x) => x.kind === 'sale' && (x.date >= since || !isPaid(x))).map((x) => prefixOf(x.number)).filter(Boolean))].sort().slice(0, 8); }, [all]);
  const applyPrefix = (p: string) => { setTxt((v) => { const digits = v.replace(/^[A-Za-z][A-Za-z0-9]*-?/, ''); return v.toUpperCase().startsWith(p + '-') ? digits : `${p}-${digits}`; }); setErr(''); focus(); };
  const go = () => {
    const t = txt.trim();
    if (!t) { setErr('Tapez le numéro du ticket.'); return; }
    const f = rankFound(findByNumber(visibleSales(me, all), t), cancels);
    if (!f.length) { setErr(`Aucun ticket n° ${t}.`); return; }
    setErr(''); setTxt('');
    if (f.length === 1) pick(f[0]); else setMany(f);
  };
  return (
    <>
      <form className={`ticket-find ${compact ? 'compact' : ''}`} data-testid="ticket-find-form" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <TextInput label="N° de ticket" value={txt} onChange={(e) => { setTxt(e.target.value.replace(/[^0-9a-z -]/gi, '')); setErr(''); }} error={err || null}
          placeholder="Ex. : T-245 ou 245" inputMode="numeric" autoComplete="off" enterKeyHint="go" data-testid="ticket-find" aria-describedby="tf-hint" />
        <button className="btn btn-primary" data-testid="ticket-find-go"><Icon name="receipt" /> Ouvrir</button>
      </form>
      {letters.length > 1 && <div className="tf-letters" data-testid="ticket-letters"><span className="small muted">Lettre :</span>{letters.map((p) => (
        <button key={p} type="button" className={`chip ${txt.toUpperCase().startsWith(p + '-') ? 'on' : ''}`} data-testid={`ticket-letter-${p}`} onClick={() => applyPrefix(p)}>{p}</button>))}</div>}
      {!compact && <p id="tf-hint" className="small muted tf-hint">Tapez le numéro imprimé en grand sur le ticket (ex. T-245, ou seulement 245), puis Entrée.</p>}
      {many && (
        <Sheet title={`${many.length} ventes portent ce numéro`} onClose={() => setMany(null)}>
          <p className="small muted">Choisissez la bonne vente (date, heure, serveur et montant).</p>
          <div className="list" data-testid="ticket-many">{many.slice(0, 12).map((x) => (
            <button key={x.id} type="button" className="list-item" onClick={() => pick(x)}>
              <div className="li-main"><div className="li-title">{x.number} {payBadge(x, cancels)}</div>
                <div className="li-sub">{frDate(x.date + 'T12:00:00')} · commande {time(x.at)} · {x.sellerName ?? '—'}</div></div>
              <strong className="num">{money(x.total, c.currency)}</strong>
            </button>))}
          </div>
        </Sheet>
      )}
      {open && <SaleSheet sale={all.find((x) => x.id === open.id) ?? open} cancel={cancels.get(open.id)} onPay={(x) => { setOpen(null); setPaying(x); }} onClose={() => { setOpen(null); focus(); }} />}
      {paying && <PaySheet sale={all.find((x) => x.id === paying.id) ?? paying} onClose={() => { setPaying(null); focus(); }} onDone={() => { setPaying(null); focus(); }} />}
    </>
  );
}

function payBadge(s: Sale, cancels: Map<string, Sale>) {
  if (cancels.has(s.id)) return <Badge kind="err">Annulée</Badge>;
  return isPaid(s) ? <Badge kind="ok">Payée</Badge> : <Badge kind="warn">Non payée</Badge>;
}

function SaleSheet({ sale, cancel, onClose, onPay }: { sale: Sale; cancel?: Sale; onClose: () => void; onPay: (s: Sale) => void }) {
  const c = useCompany();
  const can = useCan();
  const me = useCurrentUser();
  const [print, setPrint] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const ticket = { ...sale, sellerName: sale.sellerName, cancelled: cancel ? { at: cancel.at, reason: cancel.reason ?? '', byName: cancel.authorizedByName } : undefined };
  const doc = saleTicketDoc(ticket, c, { duplicate: true });
  const paid = isPaid(sale);
  const closedDay = paid && isDayClosed(cashDateOf(sale));
  const canCancel = !cancel && !closedDay && (can(perm('sales', 'add')) || canAuthorizeCancel(me)) && (idsOf(me).includes(sale.sellerId ?? '') || can('sales.all'));
  return (
    <Sheet title={`Ticket ${sale.number}`} onClose={onClose}>
      {cancel && <Notice kind="error">Vente annulée le {dtFr(cancel.at)} · motif : {cancel.reason} · autorisée par {cancel.authorizedByName}{cancel.sellerName && cancel.sellerName !== cancel.authorizedByName ? ` (demandée par ${cancel.sellerName})` : ''}.</Notice>}
      {(sale.priceChanges?.length ?? 0) > 0 && (
        <Notice kind="warn"><span data-testid="sale-price-changes">Prix modifié à la vente par {sale.sellerName ?? '—'} le {dtFr(sale.at)} : {sale.priceChanges!.map((p) => `${p.name} ${money(p.from, c.currency)} → ${money(p.to, c.currency)}${p.qty > 1 ? ` (×${p.qty})` : ''}`).join(' ; ')}.</span></Notice>
      )}
      {!cancel && (paid
        ? <Notice kind="ok"><span data-testid="sale-paid-info">Payée{sale.paidAt ? ` le ${dtFr(sale.paidAt)}` : ` le ${dtFr(sale.at)}`}{sale.paidByName ? ` · encaissée par ${sale.paidByName}` : ''}{sale.cashGiven ? ` · reçu ${money(sale.cashGiven, c.currency)}, rendu ${money(sale.cashGiven - sale.total, c.currency)}` : ''}.</span></Notice>
        : <Notice kind="warn"><span data-testid="sale-unpaid-info">Non payée · commande du {dtFr(sale.at)} par {sale.sellerName ?? '—'}. Le client règle à la caisse.</span></Notice>)}
      <TicketView doc={doc} paper={c.ticket.paper === 58 ? '58' : '80'} />
      <div className="row-end">
        {can(perm('sales', 'print')) && <button className="btn btn-ghost" onClick={() => setPrint(true)}><Icon name="printer" /> Réimprimer</button>}
        {canCancel && <button className="btn btn-ghost danger" onClick={() => setCancelling(true)}>{paid ? 'Annuler la vente' : 'Annuler la commande'}</button>}
        {!cancel && !paid && can('sales.pay') && <button className="btn btn-primary" data-testid="sheet-mark-paid" onClick={() => onPay(sale)}><Icon name="check" /> Marquer payée</button>}
      </div>
      {closedDay && !cancel && <p className="small muted">La caisse de ce jour est clôturée : une annulation demande d’abord sa réouverture.</p>}
      {print && <PrintDialog title="Réimprimer (duplicata)" docs={[{ key: 't', label: 'Duplicata', build: () => doc }]} onClose={() => setPrint(false)} />}
      {cancelling && <CancelSheet sale={sale} onClose={() => setCancelling(false)} onDone={onClose} />}
    </Sheet>
  );
}

function CancelSheet({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: () => void }) {
  const c = useCompany();
  const me = useCurrentUser();
  const self = canAuthorizeCancel(me);
  const [reason, setReason] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const a = useAction();
  return (
    <Sheet title={`Annuler le ticket ${sale.number}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await cancelSale(sale.id, reason, self ? undefined : { username, password }); toast('Vente annulée'); onDone(); }); }}>
        <Notice kind="warn">{isPaid(sale) ? <>La vente de <strong>{money(sale.total, c.currency)}</strong> sera retirée du chiffre du jour.</> : <>La commande non payée de <strong>{money(sale.total, c.currency)}</strong> sera annulée (elle n’était pas comptée dans la caisse).</>} Elle reste visible dans l’historique, marquée « Annulée », avec le motif et le nom de la personne qui l’a autorisée.</Notice>
        <TextInput label="Motif de l’annulation" value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="Ex. : erreur de saisie, client parti" autoFocus />
        {!self && <>
          <p className="small"><strong>Autorisation nécessaire.</strong> La gérante ou un responsable saisit ici son identifiant et son mot de passe.</p>
          <TextInput label="Identifiant de la personne qui autorise" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" required />
          <PasswordInput label="Son mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" required />
        </>}
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Retour</button>
          <button className="btn btn-primary danger-fill" disabled={a.busy}>Confirmer l’annulation</button>
        </div>
      </form>
    </Sheet>
  );
}

/** Encaisser une commande : montant reçu (facultatif) et monnaie à rendre, en espèces. */
function PaySheet({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: () => void }) {
  const c = useCompany();
  const a = useAction();
  const [cash, setCash] = useState<number | null>(null);
  const [key, setKey] = useState(0);
  const setTo = (v: number | null) => { setCash(v); setKey((k) => k + 1); };
  const short = cash != null && cash > 0 && cash < sale.total;
  const can = useCan();
  useTable('closings');
  const [reopening, setReopening] = useState(false);
  const closedDay = isDayClosed(sale.date);
  const day = frDate(sale.date + 'T12:00:00');
  if (reopening) return <ReopenSheet date={sale.date} onClose={() => setReopening(false)} />;
  return (
    <Sheet title={`Encaisser le ticket ${sale.number}`} onClose={onClose}>
      {closedDay && (
        <div className="stack-s" data-testid="pay-closed-day">
          <Notice kind="error"><strong>La caisse du {day} est clôturée.</strong> Ce ticket a été commandé le {day} : son encaissement doit être compté dans la caisse du {day}, jamais dans celle d’aujourd’hui. {can('cash.reopen') ? `Rouvrez la caisse du ${day} (motif noté au journal), encaissez, puis clôturez-la de nouveau.` : 'Demandez à un responsable de rouvrir cette caisse.'}</Notice>
          {can('cash.reopen') && <div><button type="button" className="btn btn-primary" data-testid="pay-reopen" onClick={() => setReopening(true)}>Rouvrir la caisse du {day}</button></div>}
        </div>
      )}
      {!closedDay && sale.date !== ymd() && <Notice kind="info"><span data-testid="pay-day-info">Commande du {day} : cet encaissement sera compté dans la caisse et le chiffre d’affaires du {day} (jour de la commande). L’heure du paiement et votre nom sont notés.</span></Notice>}
      <form className="stack" data-testid="pay-sheet" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
        await markPaid(sale.id, cash);
        toast(cash && cash > sale.total ? `Ticket ${sale.number} payé · rendre ${money(cash - sale.total, c.currency)}` : `Ticket ${sale.number} payé`);
        onDone();
      }); }}>
        <div className="sale-done">
          <div className="sd-row"><span>Commande {time(sale.at)} · {sale.sellerName ?? '—'}</span><Badge kind="warn">Non payée</Badge></div>
          <div className="small muted">{sale.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}</div>
          <div className="sd-row sd-big"><span>À payer</span><strong data-testid="pay-total">{money(sale.total, c.currency)}</strong></div>
        </div>
        <MoneyField key={key} label="Montant reçu en espèces (facultatif)" value={cash} onChange={setCash} placeholder="Ex. : 10 000" />
        <div className="chips">
          <button type="button" className="chip" onClick={() => setTo(sale.total)}>Compte juste</button>
          {QUICK.filter((q) => q > sale.total).slice(0, 3).map((q) => <button key={q} type="button" className="chip" onClick={() => setTo(q)}>{money(q, c.currency)}</button>)}
        </div>
        {cash != null && cash > 0 && (cash >= sale.total
          ? <div className="cart-change"><span>Monnaie à rendre</span><strong data-testid="pay-change">{money(cash - sale.total, c.currency)}</strong></div>
          : <div className="field-error">Il manque {money(sale.total - cash, c.currency)}.</div>)}
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Retour</button>
          <button className="btn btn-primary btn-lg" data-testid="pay-confirm" disabled={a.busy || short || closedDay}><Icon name="check" /> Confirmer le paiement</button>
        </div>
      </form>
    </Sheet>
  );
}
