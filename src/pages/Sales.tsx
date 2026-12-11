// Ventes : historique d'un jour, détail d'un ticket (réimpression, annulation autorisée) et récapitulatif
// en direct (par menu, par type, par vendeur, par heure).
import { idsOf } from '../lib/userMergePlan';
import { useMemo, useState } from 'react';
import { useCan, useCurrentUser } from '../lib/auth';
import { get, useTable } from '../lib/db';
import { frDate, money, ymd } from '../lib/format';
import { toCsv } from '../lib/csv';
import { perm } from '../lib/permissions';
import { dtFr, saleTicketDoc, summaryDoc } from '../lib/print';
import { canAuthorizeCancel, cancelMap, cancelSale, isDayClosed, recap, visibleSales, type Sale } from '../lib/sales';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, PasswordInput, Select, Sheet, TextInput, download, toast, useAction } from '../ui/kit';
import { PrintDialog, TicketView } from '../ui/print';

const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function SalesPage() {
  const c = useCompany();
  const can = useCan();
  const me = useCurrentUser();
  const all = useTable<Sale>('sales');
  useTable('closings');
  const [tab, setTab] = useState<'list' | 'recap'>('list');
  const [date, setDate] = useState(ymd());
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
  const list = scoped.filter((s) => s.kind === 'sale' && (!q || s.number.toLowerCase().includes(q.toLowerCase()) || s.lines.some((l) => l.name.toLowerCase().includes(q.toLowerCase())))).sort((a, b) => b.at.localeCompare(a.at));
  const r = useMemo(() => recap(scoped), [scoped]);
  const seeAll = !!me && can('sales.all');
  const dayLabel = frDate(date + 'T12:00:00');
  const sellerName = seller ? sellers.find(([id]) => id === seller)?.[1] : '';

  const recapDoc = () => summaryDoc(c, 'RÉCAPITULATIF DES VENTES', dayLabel + (sellerName ? ` · ${sellerName}` : seeAll ? '' : ` · ${me?.fullName}`), [
    { title: 'Résumé', rows: [['Ventes', String(r.count)], ['Total encaissé', money(r.total, c.currency)], ['Montant moyen par vente', money(r.average, c.currency)], ['Annulations', `${r.cancelledCount} (${money(r.cancelledTotal, c.currency)})`]] },
    { title: 'Par type', rows: r.byType.map((t) => [`${t.name} (${t.qty})`, money(t.total, c.currency)]) },
    { title: 'Par menu', rows: r.byItem.map((i) => [`${i.qty} × ${i.name}`, money(i.total, c.currency)]) },
    ...(seeAll && !seller ? [{ title: 'Par vendeur', rows: r.bySeller.map((s) => [`${s.name} (${s.count})`, money(s.total, c.currency)] as [string, string]) }] : []),
  ]);
  const exportCsv = () => {
    const head = ['Date', 'Heure', 'Ticket', 'Vendeur', 'Type', 'Menu', 'Quantité', 'Prix unitaire payé', 'Prix par défaut', 'Montant', 'Statut', 'Motif annulation', 'Autorisé par'];
    const rows = scoped.filter((s) => s.kind === 'sale').flatMap((s) => s.lines.map((l) => [
      s.date, time(s.at), s.number, s.sellerName ?? '', l.typeName, l.name, l.qty, l.unitPrice, l.defaultPrice ?? l.unitPrice, l.total,
      cancels.has(s.id) ? 'Annulée' : 'Payée', cancels.get(s.id)?.reason ?? '', cancels.get(s.id)?.authorizedByName ?? '',
    ]));
    download(toCsv([head, ...rows]), `ventes-${date}.csv`);
  };

  return (
    <div className="page">
      <header className="page-head row-between">
        <div><h1>Ventes</h1><p className="muted">{seeAll ? 'Toutes les ventes de l’établissement.' : 'Vos ventes.'}</p></div>
        {can(perm('sales', 'add')) && <a className="btn btn-primary" href="#/caisse"><Icon name="plate" /> Nouvelle vente</a>}
      </header>
      <div className="filters">
        <TextInput label="Jour" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        {seeAll && <Select label="Vendeur" value={seller} onChange={(e) => setSeller(e.target.value)} options={[{ value: '', label: 'Tous' }, ...sellers.map(([id, n]) => ({ value: id, label: n }))]} />}
        {tab === 'list' && <TextInput label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} placeholder="N° de ticket ou menu" />}
      </div>
      <nav className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'list'} className={tab === 'list' ? 'on' : ''} onClick={() => setTab('list')}><Icon name="receipt" size={18} /> Tickets</button>
        <button role="tab" aria-selected={tab === 'recap'} className={tab === 'recap' ? 'on' : ''} onClick={() => setTab('recap')}><Icon name="journal" size={18} /> Récapitulatif</button>
      </nav>
      <div className="kpis">
        <div className="kpi"><span>Total encaissé</span><strong data-testid="kpi-total">{money(r.total, c.currency)}</strong></div>
        <div className="kpi"><span>Ventes</span><strong>{r.count}</strong></div>
        <div className="kpi"><span>Montant moyen par vente</span><strong>{money(r.average, c.currency)}</strong></div>
        <div className="kpi"><span>Annulations</span><strong>{r.cancelledCount}</strong>{r.cancelledCount > 0 && <small className="muted">{money(r.cancelledTotal, c.currency)}</small>}</div>
      </div>

      {tab === 'list' ? (
        <Card>
          <div className="list" data-testid="sales-list">
            {list.length === 0 && <div className="empty">Aucune vente {q ? 'trouvée' : 'ce jour-là'}.</div>}
            {list.map((s) => {
              const k = cancels.get(s.id);
              return (
                <button key={s.id} className={`list-item ${k ? 'off' : ''}`} onClick={() => setOpen(s)}>
                  <div className="li-main"><div className="li-title">{s.number} · {time(s.at)} {k && <Badge kind="err">Annulée</Badge>}</div>
                    <div className="li-sub">{s.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}{seeAll ? ` · ${s.sellerName}` : ''}{s.priceChanges?.length ? ' · prix modifié' : ''}</div></div>
                  <strong className="num">{money(s.total, c.currency)}</strong>
                </button>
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
        </div>
      )}
      {open && <SaleSheet sale={open} cancel={cancels.get(open.id)} onClose={() => setOpen(null)} />}
      {print && <PrintDialog title="Imprimer le récapitulatif" docs={[{ key: 'r', label: 'Récapitulatif', build: recapDoc }]} onClose={() => setPrint(false)} />}
    </div>
  );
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

function SaleSheet({ sale, cancel, onClose }: { sale: Sale; cancel?: Sale; onClose: () => void }) {
  const c = useCompany();
  const can = useCan();
  const me = useCurrentUser();
  const [print, setPrint] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const ticket = { ...sale, cancelled: cancel ? { at: cancel.at, reason: cancel.reason ?? '', byName: cancel.authorizedByName } : undefined };
  const doc = saleTicketDoc(ticket, c, { duplicate: true });
  const canCancel = !cancel && !isDayClosed(sale.date) && (can(perm('sales', 'add')) || canAuthorizeCancel(me)) && (idsOf(me).includes(sale.sellerId ?? '') || can('sales.all'));
  return (
    <Sheet title={`Ticket ${sale.number}`} onClose={onClose}>
      {cancel && <Notice kind="error">Vente annulée le {dtFr(cancel.at)} · motif : {cancel.reason} · autorisée par {cancel.authorizedByName}{cancel.sellerName && cancel.sellerName !== cancel.authorizedByName ? ` (demandée par ${cancel.sellerName})` : ''}.</Notice>}
      {(sale.priceChanges?.length ?? 0) > 0 && (
        <Notice kind="warn"><span data-testid="sale-price-changes">Prix modifié à la vente par {sale.sellerName ?? '—'} le {dtFr(sale.at)} : {sale.priceChanges!.map((p) => `${p.name} ${money(p.from, c.currency)} → ${money(p.to, c.currency)}${p.qty > 1 ? ` (×${p.qty})` : ''}`).join(' ; ')}.</span></Notice>
      )}
      <TicketView doc={doc} paper={c.ticket.paper === 58 ? '58' : '80'} />
      <div className="row-end">
        {can(perm('sales', 'print')) && <button className="btn btn-ghost" onClick={() => setPrint(true)}><Icon name="printer" /> Réimprimer</button>}
        {canCancel && <button className="btn btn-ghost danger" onClick={() => setCancelling(true)}>Annuler la vente</button>}
      </div>
      {isDayClosed(sale.date) && !cancel && <p className="small muted">La caisse de ce jour est clôturée : une annulation demande d’abord sa réouverture.</p>}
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
        <Notice kind="warn">La vente de <strong>{money(sale.total, c.currency)}</strong> sera retirée du chiffre du jour. Elle reste visible dans l’historique, marquée « Annulée », avec le motif et le nom de la personne qui l’a autorisée.</Notice>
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
