// Caisse tactile : les menus du jour en gros boutons, le panier, le montant reçu et la monnaie à rendre.
// Paiement en espèces uniquement. Le ticket peut sortir automatiquement après chaque vente.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCan } from '../lib/auth';
import { getMeta, useMeta, useTable } from '../lib/db';
import { frDate, money, ymd } from '../lib/format';
import { sellable, type DayMenu, type MenuItem, type MenuType } from '../lib/menus';
import { perm } from '../lib/permissions';
import { defaultTarget, printTo, saleTicketDoc } from '../lib/print';
import { addToCart, cartTotal, createSale, deviceCode, usedDeviceCodes, isDayClosed, parseQty, setLineQty, setLinePrice, type CartLine, type Sale } from '../lib/sales';
import { useCompany } from '../lib/settings';
import { pendingDays, type Closing } from '../lib/cash';
import { Icon } from '../ui/icons';
import { DishPhoto } from '../ui/dish';
import { holdUpdate } from '../lib/install';
import { Badge, Notice, Sheet, toast, useAction } from '../ui/kit';
import { PrintDialog, TicketView } from '../ui/print';
import { MoneyField } from './Menus';
import { TicketFinder } from './Sales';

const QUICK = [1000, 2000, 5000, 10000, 20000];

export function PosPage() {
  const c = useCompany();
  const can = useCan();
  const date = ymd();
  const types = useTable<MenuType>('menuTypes');
  const items = useTable<MenuItem>('menuItems');
  const dayMenus = useTable<DayMenu>('dayMenus');
  useTable('closings');
  useMeta('deviceCode', '');
  const myId = useMeta<string>('deviceId', '');
  const devTable = useTable<{ id: string; name?: string; code?: string; createdAt: string; updatedAt: string }>('devices');
  const salesTable = useTable<Sale>('sales');
  const codeDup = useMemo(() => usedDeviceCodes(myId, devTable, salesTable).get(deviceCode()), [myId, devTable, salesTable]);
  const groups = useMemo(() => sellable(date, dayMenus.find((d) => d.date === date), items.slice().sort((a, b) => a.order - b.order), types.slice().sort((a, b) => a.order - b.order)), [date, dayMenus, items, types]);
  const [typeId, setTypeId] = useState<string>('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  useEffect(() => { holdUpdate('caisse', cart.length > 0); return () => holdUpdate('caisse', false); }, [cart.length]);
  const [cash, setCash] = useState<number | null>(null);
  const [cashKey, setCashKey] = useState(0);
  const [showCart, setShowCart] = useState(false);
  const [done, setDone] = useState<Sale | null>(null);
  const [priceOf, setPriceOf] = useState<number | null>(null);
  const [removeAsk, setRemoveAsk] = useState<number | null>(null);   // quantité 0 ou vide : retirer la ligne ?   // ligne du panier dont on change le prix
  const canPrice = can('sales.price');
  const a = useAction();
  const total = cartTotal(cart);
  const count = cart.reduce((s, l) => s + l.qty, 0);
  const closed = isDayClosed(date);
  const shown = typeId === 'all' ? groups : groups.filter((g) => g.type.id === typeId);
  const qtyOf = (itemId: string) => cart.filter((l) => l.itemId === itemId).reduce((s, l) => s + l.qty, 0);
  const setCashTo = (v: number | null) => { setCash(v); setCashKey((k) => k + 1); };

  const canPay = can('sales.pay');
  const [askPrint, setAskPrint] = useState(false);
  const pay = (mode: 'pay' | 'order') => a.run(async () => {
    const s = await createSale(cart, mode === 'pay' ? cash : null, mode);
    setCart([]); setCashTo(null); setShowCart(false); setDone(s);
    // Commande : le ticket est imprimé (automatiquement si l'impression automatique est réglée, sinon la fenêtre d'impression s'ouvre).
    setAskPrint(mode === 'order' && !getMeta<boolean>('printAuto', false) && can(perm('sales', 'print')));
    if (getMeta<boolean>('printAuto', false)) {
      printTo(defaultTarget(), saleTicketDoc(s, c), Math.max(1, c.ticket.copies || 1)).then((m) => toast(m), (e) => { if (e?.name !== 'NotFoundError') toast('Ticket non imprimé : ' + (e?.message ?? e), 'error'); });
    }
  });

  const cartView = (
    <div className="pos-cart-body" data-testid="cart">
      {cart.length === 0 ? <div className="empty">Touchez un menu pour l’ajouter.</div> : (
        <div className="cart-lines">
          {cart.map((l, idx) => (
            <div key={l.itemId + l.unitPrice} className="cart-line">
              <div className="cl-name"><strong>{l.name}</strong>
                {canPrice
                  ? <button type="button" className="cl-price" data-testid="line-price" aria-label={`Prix de ${l.name} : ${money(l.unitPrice, c.currency)}, toucher pour changer`} onClick={() => setPriceOf(idx)}>{money(l.unitPrice, c.currency)} <Icon name="edit" size={14} /></button>
                  : <span className="small muted">{money(l.unitPrice, c.currency)}</span>}
                {l.defaultPrice != null && l.unitPrice !== l.defaultPrice && <span className="small cl-changed" data-testid="price-changed">prix habituel {money(l.defaultPrice, c.currency)}</span>}
              </div>
              <div className="cl-qty">
                <button type="button" className="icon-btn" aria-label={`Retirer un ${l.name}`} onClick={() => setCart(addToCart(cart, l, -1))}>−</button>
                <QtyInput key={l.itemId + l.unitPrice + ":" + l.qty} line={l} onQty={(n) => setCart(setLineQty(cart, idx, n))} onAskRemove={() => setRemoveAsk(idx)} />
                <button type="button" className="icon-btn" aria-label={`Ajouter un ${l.name}`} onClick={() => setCart(addToCart(cart, l, 1))}>+</button>
              </div>
              <strong className="cl-total num">{money(l.qty * l.unitPrice, c.currency)}</strong>
            </div>
          ))}
        </div>
      )}
      <div className="cart-total"><span>Total</span><strong data-testid="cart-total">{money(total, c.currency)}</strong></div>
 {cart.length > 0 && canPay && <>
        <MoneyField key={cashKey} label="Montant reçu (si le client paie maintenant)" value={cash} onChange={setCash} placeholder="Ex. : 10 000" />
        <div className="chips">
          <button type="button" className="chip" onClick={() => setCashTo(total)}>Compte juste</button>
          {QUICK.filter((q) => q > total).slice(0, 3).map((q) => <button key={q} type="button" className="chip" onClick={() => setCashTo(q)}>{money(q, c.currency)}</button>)}
        </div>
        {cash != null && cash > 0 && (cash >= total
          ? <div className="cart-change"><span>À rendre</span><strong data-testid="change">{money(cash - total, c.currency)}</strong></div>
          : <div className="field-error">Il manque {money(total - cash, c.currency)}.</div>)}
      </>}
      {a.error && <div className="field-error" role="alert">{a.error}</div>}
      <div className="row-end">
        {cart.length > 0 && <button type="button" className="btn btn-ghost" onClick={() => { setCart([]); setCashTo(null); }}>Vider</button>}
      </div>
      <div className="pos-actions">
        <button type="button" className={`btn ${canPay ? 'btn-ghost btn-order' : 'btn-primary'} btn-lg`} data-testid="pos-order" disabled={!cart.length || a.busy}
          title="Le client règle plus tard à la caisse avec son ticket" onClick={() => pay('order')}><Icon name="receipt" /> Commande (non payée)</button>
        {canPay && <button type="button" className="btn btn-primary btn-lg" data-testid="pos-pay" disabled={!cart.length || a.busy || (cash != null && cash > 0 && cash < total)} onClick={() => pay('pay')}><Icon name="check" /> Encaisser maintenant {cart.length ? money(total, c.currency) : ''}</button>}
      </div>
    </div>
  );

  return (
    <div className="page pos">
      <header className="page-head row-between">
        <div><h1>Caisse</h1><p className="muted">{frDate(date + 'T12:00:00')} · tickets <strong data-testid="pos-code">{deviceCode()}-…</strong></p></div>
        {can(perm('sales', 'view')) && <a className="btn btn-ghost" href="#/ventes"><Icon name="receipt" /> Ventes du jour</a>}
      </header>
      {(canPay || can(perm('cash', 'validate'))) && <PendingDays sales={salesTable} />}
      {canPay && <div className="card pos-find"><TicketFinder compact /><span className="small muted">Client qui apporte son ticket : tapez le numéro imprimé en grand, puis Entrée.</span></div>}
      {codeDup && <Notice kind="warn"><span data-testid="pos-code-dup">La lettre de ticket <strong>{deviceCode()}</strong> est aussi utilisée par « {codeDup} » : changez-la dans <a href="#/parametres/imprimantes">Paramètres › Imprimantes</a> pour ne pas avoir deux tickets identiques.</span></Notice>}
      {closed && <Notice kind="warn">La caisse d’aujourd’hui est clôturée : aucune vente ne peut être ajoutée tant qu’un responsable ne l’a pas rouverte.</Notice>}
      {!groups.length ? (
        <Notice kind="warn">Le menu du jour n’est pas encore composé : rien à vendre pour l’instant.{' '}
          {can(perm('dayMenu', 'add')) ? <a className="link inline" href="#/menu-du-jour">Composer le menu du jour</a> : 'Demandez à la gérante de le composer.'}</Notice>
      ) : (
        <div className="pos-grid">
          <section className="pos-menu">
            <nav className="tabs" aria-label="Types de menus">
              <button className={typeId === 'all' ? 'on' : ''} onClick={() => setTypeId('all')}>Tout</button>
              {groups.map((g) => <button key={g.type.id} className={typeId === g.type.id ? 'on' : ''} onClick={() => setTypeId(g.type.id)}>{g.type.name}</button>)}
            </nav>
            {shown.map((g) => (
              <div key={g.type.id} className="stack-s">
                <h2 className="pos-type">{g.type.name}</h2>
                <div className="pos-items">
                  {g.items.map(({ item, price }) => {
                    const q = qtyOf(item.id);
                    const base = { itemId: item.id, typeId: g.type.id, name: item.name, typeName: g.type.name, defaultPrice: price, altPrices: item.altPrices };
                    const alts = canPrice ? (item.altPrices ?? []).filter((p) => p !== price) : [];
                    return (
                      <div key={item.id} className="pos-cell">
                        <button type="button" className={`pos-item ${q ? 'in' : ''}`} disabled={closed} aria-label={`${item.name}, ${money(price, c.currency)}`}
                          onClick={() => setCart(addToCart(cart, { ...base, unitPrice: price }))}>
                          <DishPhoto item={item} />
                          <span className="pi-text"><span className="pi-name">{item.name}</span>
                          <span className="pi-price">{money(price, c.currency)}</span></span>
                          {q > 0 && <span className="pi-qty">{q}</span>}
                        </button>
                        {alts.length > 0 && (
                          <div className="pi-alts" data-testid={`alts-${item.name}`}>
                            {alts.map((p) => <button key={p} type="button" className="chip" disabled={closed} aria-label={`${item.name} à ${money(p, c.currency)}`} onClick={() => setCart(addToCart(cart, { ...base, unitPrice: p }))}>{money(p, c.currency)}</button>)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
          <aside className="card pos-cart"><h2 className="card-title"><Icon name="receipt" /> Vente en cours</h2>{cartView}</aside>
        </div>
      )}
      {groups.length > 0 && (
        <div className="pos-bar">
          <span><strong>{count}</strong> article{count > 1 ? 's' : ''} · <strong>{money(total, c.currency)}</strong></span>
          <button type="button" className="btn btn-primary" disabled={!cart.length} onClick={() => setShowCart(true)}>{canPay ? 'Panier et encaissement' : 'Panier et commande'}</button>
        </div>
      )}
      {showCart && <Sheet title="Vente en cours" onClose={() => setShowCart(false)}>{cartView}</Sheet>}
      {done && <SaleDone sale={done} autoPrint={askPrint} onClose={() => { setDone(null); setAskPrint(false); }} />}
      {removeAsk != null && cart[removeAsk] && (
        <Sheet title="Retirer du panier ?" onClose={() => setRemoveAsk(null)}>
          <p>Quantité 0 : retirer <b>{cart[removeAsk].name}</b> ({money(cart[removeAsk].unitPrice, c.currency)}) du panier ?</p>
          <div className="row-end">
            <button className="btn btn-ghost" onClick={() => setRemoveAsk(null)}>Garder ({cart[removeAsk].qty})</button>
            <button className="btn btn-primary" onClick={() => { setCart(setLineQty(cart, removeAsk, 0)); setRemoveAsk(null); }}>Retirer la ligne</button>
          </div>
        </Sheet>
      )}
      {priceOf != null && cart[priceOf] && <PriceSheet line={cart[priceOf]} onClose={() => setPriceOf(null)} onPick={(p) => { setCart(setLinePrice(cart, priceOf, p)); setPriceOf(null); }} />}
    </div>
  );
}

/** Quantité d'une ligne, saisissable : toucher le nombre ouvre le clavier numérique, Entrée ou toucher ailleurs valide. */
function QtyInput({ line, onQty, onAskRemove }: { line: CartLine; onQty: (n: number) => void; onAskRemove: () => void }) {
  const [txt, setTxt] = useState(String(line.qty));
  const [err, setErr] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const commit = () => {
    const r = parseQty(txt);
    if ('qty' in r) { setErr(''); if (r.qty !== line.qty) onQty(r.qty); else setTxt(String(line.qty)); }
    else if ('remove' in r) { setTxt(String(line.qty)); onAskRemove(); }
    else { setErr(r.error); setTxt(String(line.qty)); toast(r.error, 'error'); }
  };
  return (
    <input ref={ref} className={`qty-input num ${err ? 'bad' : ''}`} value={txt} inputMode="numeric" pattern="[0-9]*" enterKeyHint="done" autoComplete="off" maxLength={4}
      aria-label={`Quantité de ${line.name}`} data-testid="line-qty"
      onFocus={(e) => e.target.select()} onClick={(e) => (e.target as HTMLInputElement).select()}
      onChange={(e) => setTxt(e.target.value.replace(/[^0-9]/g, ''))}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ref.current?.blur(); } if (e.key === 'Escape') { setTxt(String(line.qty)); ref.current?.blur(); } }}
      onBlur={commit} />
  );
}

/** Prix réellement payé pour une ligne : un des prix proposés, ou un autre montant (> 0, en Ariary). */
function PriceSheet({ line, onClose, onPick }: { line: CartLine; onClose: () => void; onPick: (p: number) => void }) {
  const c = useCompany();
  const def = line.defaultPrice ?? line.unitPrice;
  const options = [...new Set([def, ...(line.altPrices ?? [])])].sort((a, b) => a - b);
  const [other, setOther] = useState<number | null>(null);
  const [err, setErr] = useState('');
  return (
    <Sheet title={`Prix de « ${line.name} »`} onClose={onClose}>
      <p className="muted">Choisissez le prix réellement payé{line.qty > 1 ? ` (pour les ${line.qty})` : ''}. Prix par défaut : <b>{money(def, c.currency)}</b>.</p>
      <div className="chips" data-testid="price-options">
        {options.map((p) => <button key={p} type="button" className={`chip ${p === line.unitPrice ? 'on' : ''}`} aria-pressed={p === line.unitPrice} onClick={() => onPick(p)}>{money(p, c.currency)}{p === def ? ' (par défaut)' : ''}</button>)}
      </div>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!other || other <= 0) { setErr('Indiquez un montant supérieur à 0 Ar.'); return; } onPick(other); }}>
        <MoneyField label="Autre prix (Ar)" value={other} onChange={(v) => { setOther(v); setErr(''); }} placeholder="Ex. : 5 000" />
        {err && <div className="field-error" role="alert">{err}</div>}
        <div className="row-end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary">Appliquer ce prix</button>
        </div>
      </form>
    </Sheet>
  );
}

function SaleDone({ sale, onClose, autoPrint }: { sale: Sale; onClose: () => void; autoPrint?: boolean }) {
  const c = useCompany();
  const can = useCan();
  const [print, setPrint] = useState(!!autoPrint);
  const doc = useMemo(() => saleTicketDoc(sale, c), [sale, c]);
  const order = sale.payState === 'unpaid';
  return (
    <Sheet title={order ? 'Commande enregistrée' : 'Vente enregistrée'} onClose={onClose}>
      <div className="sale-done" data-testid="sale-done">
        <div className="sd-big"><Icon name="check" size={28} /> Ticket n° <strong>{sale.number}</strong> {order ? <Badge kind="warn">Non payée</Badge> : <Badge kind="ok">Payée</Badge>}</div>
        {order && <p className="small" data-testid="order-hint">Donnez le ticket au client : il le présente à la caisse pour régler.</p>}
        <div className="sd-row"><span>{order ? 'À payer à la caisse' : 'Total'}</span><strong>{money(sale.total, c.currency)}</strong></div>
        {sale.cashGiven != null && <div className="sd-row sd-change"><span>À rendre</span><strong>{money(sale.cashGiven - sale.total, c.currency)}</strong></div>}
      </div>
      <TicketView doc={doc} paper={c.ticket.paper === 58 ? '58' : '80'} />
      <div className="row-end">
        {can(perm('sales', 'print')) && <button className="btn btn-ghost" onClick={() => setPrint(true)}><Icon name="printer" /> Imprimer le ticket</button>}
        <button className="btn btn-primary" onClick={onClose} autoFocus>Nouvelle vente</button>
      </div>
      {print && <PrintDialog title="Imprimer le ticket" docs={[{ key: 't', label: 'Ticket', build: () => doc }]} onClose={() => setPrint(false)} />}
    </Sheet>
  );
}


/** Jours précédents pas terminés : ventes non payées et caisses non clôturées, avec un lien vers le bon jour. */
function PendingDays({ sales }: { sales: Sale[] }) {
  const c = useCompany();
  const closings = useTable<Closing>('closings');
  const p = useMemo(() => pendingDays(ymd(), sales, closings), [sales, closings]);
  if (!p.unpaid.length && !p.unclosed.length) return null;
  const d = (x: string) => frDate(x + 'T12:00:00');
  return (
    <div className="notice notice-error pos-pending" role="alert" data-testid="pos-pending">
      <Icon name="alert" />
      <div className="stack-s">
        <strong>Jours précédents à terminer : à traiter dans le bon jour</strong>
        {p.unpaid.map((u) => (
          <div key={'u' + u.date} className="pp-row" data-testid="pos-pending-unpaid">
            <span>{u.count} vente{u.count > 1 ? 's' : ''} non payée{u.count > 1 ? 's' : ''} du {d(u.date)} ({money(u.total, c.currency)})</span>
            <a className="btn btn-sm btn-ghost" href={`#/ventes?statut=non-payees&jour=${u.date}`}>Encaisser (caisse du {d(u.date)})</a>
          </div>
        ))}
        {p.unclosed.map((x) => (
          <div key={'c' + x} className="pp-row" data-testid="pos-pending-unclosed">
            <span>Caisse du {d(x)} pas clôturée</span>
            <a className="btn btn-sm btn-ghost" href={`#/caisse-du-jour?jour=${x}`}>Clôturer le {d(x)}</a>
          </div>
        ))}
      </div>
    </div>
  );
}
