// Achats et dépenses : saisie rapide, liste par période, totaux, annulation, catégories personnalisables.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useCan, useCurrentUser } from '../lib/auth';
import { useTable } from '../lib/db';
import { frDate, lineTotal, money, parseNumber, ymd } from '../lib/format';
import { toCsv } from '../lib/csv';
import { perm } from '../lib/permissions';
import { summaryDoc } from '../lib/print';
import {
  addExpense, amountOnly, cancelExpense, isMonthlyCharge, changePaidBy, canPayAsAdmin, paidShort, scopeExpenses, cancelledIds, IMPUTATIONS, PAID_BY, RECEIVED_BY, saveCategory, saveDishGroup, totals, makeImputer,
  type Category, type DishGroup, type Expense, type ExpenseInput, type Flow, type Imputation, type PaidBy,
  canCreateCategory, createCategory, mergeCategory, similarCategories, normCat,
} from '../lib/expenses';
import type { MenuItem, MenuType } from '../lib/menus';
import type { Sale } from '../lib/sales';
import { destLabel } from '../lib/margin';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, Segmented, Select, Sheet, TextInput, Toggle, download, toast, useAction } from '../ui/kit';
import { PeriodPicker, usePeriod } from '../ui/period';
import { PrintDialog } from '../ui/print';
import { MoneyField } from './Menus';

/** Petit pictogramme de catégorie (vue groupée) ; catégories créées par l'utilisateur : d'après le nom. */
const PICT: [RegExp, string][] = [[/viande|volaille|porc|boeuf|bœuf|poulet|akoho|omby/, '🍖'], [/poisson|crevette|fruits de mer/, '🐟'], [/l[ée]gume|br[eè]de|anana|ravitoto|fruit/, '🥬'], [/riz|vary/, '🍚'],
  [/[ée]picerie|macaroni|p[aâ]tes|farine|sucre/, '🛒'], [/huile|\bsel\b|condiment|[ée]pices?\b/, '🧂'], [/boisson|jus|bi[eè]re|eau min/, '🥤'], [/charbon|gaz|bois|combustible/, '🔥'], [/emballage|ustensile|savon|sachet/, '📦'],
  [/loyer/, '🏠'], [/[ée]lectricit|jirama|eau/, '💡'], [/salaire|personnel/, '👥'], [/t[ée]l[ée]phone|cr[ée]dit|internet/, '📞'], [/soupe|plat/, '🍲']];
const catPict = (id: string, name: string, flow: Flow) => (flow === 'income' ? '💰' : PICT.find(([r]) => r.test(`${id} ${name}`.toLowerCase()))?.[1] ?? '🏷️');
const IMP_LABEL: Record<Imputation, string> = { day: 'du jour', week: 'de la semaine', month: 'du mois' };
const UNITS = ['pièce', 'kg', 'g', 'litre', 'kapoaka', 'sac', 'botte', 'paquet', 'bouteille', 'mois', 'forfait'];
const nowTime = () => new Date().toTimeString().slice(0, 5);

export function ExpensesPage() {
  const can = useCan();
  const [tab, setTab] = useState<'list' | 'cats'>('list');
  return (
    <div className="page">
      <header className="page-head"><h1>Achats et dépenses</h1><p className="muted">Achats du jour, de la semaine, charges du mois et recettes diverses.</p></header>
      <nav className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'list'} className={tab === 'list' ? 'on' : ''} onClick={() => setTab('list')}><Icon name="receipt" size={18} /> Opérations</button>
        {can(perm('expenses', 'view')) && <button role="tab" aria-selected={tab === 'cats'} className={tab === 'cats' ? 'on' : ''} onClick={() => setTab('cats')}><Icon name="list" size={18} /> Catégories</button>}
      </nav>
      {tab === 'list' ? <Operations /> : <Categories />}
    </div>
  );
}

function Operations() {
  const c = useCompany();
  const can = useCan();
  const p = usePeriod('day');
  // Sans le droit « charges du mois » (Gérante, Vendeurs) : les opérations imputées au mois sont invisibles.
  // Sans le droit « toutes les dépenses » (Gérante, Vendeurs) : seulement ce que la personne a saisi elle-même (1.8.1).
  const me = useCurrentUser();
  const monthly = can('expenses.monthly');
  const everyone = can('expenses.all');
  const rawAll = useTable<Expense>('expenses');
  const all = useMemo(() => scopeExpenses(rawAll, { monthly, all: everyone, meId: me?.id, meName: me?.fullName }), [rawAll, monthly, everyone, me?.id, me?.fullName]);
  const [mode, setModeState] = useState<'cat' | 'time'>(() => (localStorage.getItem('resto1.expensesView') === 'time' ? 'time' : 'cat'));
  const setMode = (m: 'cat' | 'time') => { setModeState(m); try { localStorage.setItem('resto1.expensesView', m); } catch { /* */ } };
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const cats = useTable<Category>('expenseCategories').filter((x) => monthly || x.imputation !== 'month');
  const [flow, setFlow] = useState<'' | Flow>('');
  const [cat, setCat] = useState('');
  const [paid, setPaid] = useState<'' | PaidBy>('');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<Flow | null>(null);
  const [open, setOpen] = useState<Expense | null>(null);
  const [print, setPrint] = useState(false);
  const cancelled = cancelledIds(all);
  const inPeriod = all.filter((e) => e.date >= p.range.from && e.date <= p.range.to);
  const sales = useTable<Sale>('sales');
  const t = useMemo(() => totals(all, p.range, makeImputer(sales)), [all, sales, p.range.from, p.range.to]);
  const list = inPeriod.filter((e) => !e.cancelOf && (!flow || e.flow === flow) && (!cat || e.categoryId === cat) && (!paid || e.paidBy === paid)
    && (!q || `${e.categoryName} ${e.description} ${e.destinationName ?? ''} ${e.destItemName ?? ''} ${e.byName ?? ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const shownTotal = list.filter((e) => !cancelled.has(e.id)).reduce((s, e) => s + (e.flow === 'expense' ? e.total : 0), 0);
  const shownIncome = list.filter((e) => !cancelled.has(e.id)).reduce((s, e) => s + (e.flow === 'income' ? e.total : 0), 0);
  const grouped = !cat && mode === 'cat';
  // Vue par catégorie : un en-tête par catégorie (nombre de lignes, sous-total), triées par montant décroissant.
  const groups = useMemo(() => {
    const m = new Map<string, { id: string; name: string; flow: Flow; items: Expense[]; total: number }>();
    for (const e of list) {
      const g = m.get(e.categoryId) ?? { id: e.categoryId, name: e.categoryName, flow: e.flow, items: [], total: 0 };
      g.items.push(e); if (!cancelled.has(e.id)) g.total += e.total; m.set(e.categoryId, g);
    }
    return [...m.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'fr'));
  }, [list, cancelled]);
  const toggle = (id: string) => setClosed((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const row = (e: Expense, inGroup = false) => {
    const off = cancelled.has(e.id);
    return (
      <button key={e.id} className={`list-item ${off ? 'off' : ''}`} onClick={() => setOpen(e)}>
        <div className="li-main">
          <div className="li-title">{inGroup ? (e.description || e.categoryName) : <>{e.categoryName}{e.description ? ` · ${e.description}` : ''}</>} {!inGroup && e.flow === 'income' && <Badge kind="ok">Recette</Badge>} {off && <Badge kind="err">Annulée</Badge>}</div>
          <div className="li-sub">{frDate(e.date + 'T12:00:00')} {e.time} · {amountOnly(e) ? null : <>{String(e.qty).replace('.', ',')} {e.unit} × {money(e.unitPrice, c.currency)} · </>}{IMP_LABEL[e.imputation]} · {paidShort(e.paidBy)}{e.destinationName ? ` · ${e.destinationName}` : ''}{everyone && e.byName ? ` · saisi par ${e.byName}` : ''}</div>
        </div>
        <strong className="num">{e.flow === 'income' ? '+' : ''}{money(e.total, c.currency)}</strong>
      </button>
    );
  };

  const exportCsv = () => {
    const head = ['Date', 'Heure', 'Type', 'Catégorie', 'Destination', 'Description', 'Quantité', 'Unité', 'Prix unitaire', 'Montant', 'Imputation', 'Payé par', 'Saisi par', 'Statut', 'Motif annulation'];
    const rows = inPeriod.filter((e) => !e.cancelOf).map((e) => [e.date, e.time, e.flow === 'expense' ? 'Dépense' : 'Recette', e.categoryName, e.flow === 'expense' ? destLabel(e) : '', e.description, ...(amountOnly(e) ? ['', '', ''] : [String(e.qty).replace('.', ','), e.unit, e.unitPrice]), e.total,
      IMP_LABEL[e.imputation], paidShort(e.paidBy), e.byName ?? '', cancelled.has(e.id) ? 'Annulée' : 'Valide', all.find((x) => x.cancelOf === e.id)?.reason ?? '']);
    download(toCsv([head, ...rows]), `depenses-${p.range.from}_${p.range.to}.csv`);
  };
  const doc = () => summaryDoc(c, 'ACHATS ET DÉPENSES', p.label, [
    { title: 'Totaux', rows: [['Dépenses', money(t.expenses, c.currency)], ['  dont caisse', money(t.byCash, c.currency)], ['  dont Administrateur', money(t.byAdmin, c.currency)], ['  dont propriétaire', money(t.byOwner, c.currency)], ['Recettes diverses', money(t.income, c.currency)]] },
    { title: 'Par catégorie', rows: t.byCategory.map((x) => [`${x.name}${x.flow === 'income' ? ' (recette)' : ''}`, money(x.total, c.currency)]) },
    { title: 'Détail', rows: list.filter((e) => !cancelled.has(e.id)).map((e) => [`${e.date.slice(8)}/${e.date.slice(5, 7)} ${e.categoryName}${e.description ? ' - ' + e.description : ''}`, money(e.total, c.currency)]) },
  ]);

  return (
    <div className="stack">
      <div className="row-between">
        <PeriodPicker p={p} />
        {can(perm('expenses', 'add')) && (
          <div className="row-wrap">
            <button className="btn btn-primary" onClick={() => setAdding('expense')}><Icon name="cash" /> Nouvelle dépense</button>
            <button className="btn btn-ghost" onClick={() => setAdding('income')}>+ Recette diverse</button>
          </div>
        )}
      </div>
      {(!monthly || !everyone) && <Notice kind="info"><span data-testid="expenses-restricted">{everyone ? 'Vous voyez les achats et dépenses du jour et de la semaine.' : 'Vous voyez seulement les achats, dépenses et recettes que vous avez saisis vous-même, tous filtres confondus.'}{!monthly && ' Les charges du mois (salaires, loyer, JIRAMA, téléphone…) sont gérées par l’administration.'}</span></Notice>}
      <div className="kpis">
        <div className="kpi"><span>Dépenses payées</span><strong data-testid="kpi-expenses">{money(t.expenses, c.currency)}</strong></div>
        <div className="kpi"><span>dont par la caisse</span><strong data-testid="kpi-cash">{money(t.byCash, c.currency)}</strong></div>
        {(t.byAdmin !== 0 || canPayAsAdmin()) && <div className="kpi"><span>dont par l’Administrateur</span><strong data-testid="kpi-admin">{money(t.byAdmin, c.currency)}</strong></div>}
        <div className="kpi"><span>dont par le propriétaire</span><strong>{money(t.byOwner, c.currency)}</strong></div>
        <div className="kpi"><span>Charges imputées à la période</span><strong data-testid="kpi-imputed">{money(t.imputed, c.currency)}</strong><small className="muted">{monthly ? 'avec la part des achats de la semaine et des charges du mois' : 'avec la part des achats de la semaine'}</small></div>
        <div className="kpi"><span>Recettes diverses</span><strong>{money(t.income, c.currency)}</strong></div>
      </div>
      <div className="filters">
        <Select label="Type" value={flow} onChange={(e) => setFlow(e.target.value as any)} options={[{ value: '', label: 'Tout' }, { value: 'expense', label: 'Dépenses' }, { value: 'income', label: 'Recettes diverses' }]} />
        <Select label="Catégorie" value={cat} onChange={(e) => setCat(e.target.value)} options={[{ value: '', label: 'Toutes' }, ...cats.slice().sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((x) => ({ value: x.id, label: x.name }))]} />
        <Select label="Payé par" value={paid} onChange={(e) => setPaid(e.target.value as any)} options={[{ value: '', label: 'Tous' }, { value: 'cash', label: 'Caisse (Gérante)' }, { value: 'admin', label: 'Administrateur' }, { value: 'owner', label: 'Propriétaire' }]} />
        <TextInput label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Description, catégorie…" />
      </div>
      {!cat && (
        <div className="row-wrap" data-testid="expense-view">
          <Segmented label="Affichage" value={mode} onChange={setMode} options={[{ value: 'cat', label: 'Par catégorie', icon: 'list' }, { value: 'time', label: 'Chronologique', icon: 'clock' }]} />
          {grouped && groups.length > 1 && <button type="button" className="btn btn-ghost btn-sm" data-testid="exp-toggle-all" onClick={() => setClosed(closed.size ? new Set() : new Set(groups.map((g) => g.id)))}>{closed.size ? 'Tout déplier' : 'Tout replier'}</button>}
        </div>
      )}
      <Card>
        <div className={`list ${grouped ? 'exp-grouped' : ''}`} data-testid="expense-list">
          {list.length === 0 && <div className="empty">Aucune opération sur cette période.</div>}
          {grouped ? groups.map((g) => {
            const isOpen = !closed.has(g.id);
            return (
              <div key={g.id} className="exp-group" data-testid="exp-group" data-cat={g.name}>
                <button type="button" className="exp-group-head" aria-expanded={isOpen} data-testid="exp-group-toggle" onClick={() => toggle(g.id)}>
                  <span className={`exp-chev ${isOpen ? '' : 'rot'}`}><Icon name="chevronDown" size={20} /></span>
                  <span className="exp-pict" aria-hidden="true">{catPict(g.id, g.name, g.flow)}</span>
                  <span className="li-main"><span className="li-title">{g.name} {g.flow === 'income' && <Badge kind="ok">Recette</Badge>}</span><span className="li-sub">{g.items.length} ligne{g.items.length > 1 ? 's' : ''}{(() => { const k = g.items.filter((e) => cancelled.has(e.id)).length; return k ? ` dont ${k} annulée${k > 1 ? 's' : ''} (hors sous-total)` : ''; })()}</span></span>
                  <strong className="num" data-testid="exp-group-total">{g.flow === 'income' ? '+' : ''}{money(g.total, c.currency)}</strong>
                </button>
                {isOpen && <div className="exp-group-items">{g.items.map((e) => row(e, true))}</div>}
              </div>
            );
          }) : list.map((e) => row(e))}
        </div>
        {list.length > 0 && (
          <div className="list-foot" data-testid="exp-grand-total">
            <span className="muted">{list.length} opération(s){grouped ? ` · ${groups.length} catégorie${groups.length > 1 ? 's' : ''}` : ''}</span>
            <strong>{grouped ? 'Total général des dépenses' : 'Dépenses affichées'} : {money(shownTotal, c.currency)}{shownIncome ? ` · Recettes : +${money(shownIncome, c.currency)}` : ''}</strong>
          </div>
        )}
      </Card>
      <div className="row-end">
        {can(perm('expenses', 'print')) && <button className="btn btn-ghost" onClick={() => setPrint(true)}><Icon name="printer" /> Imprimer</button>}
        {can(perm('expenses', 'export')) && <button className="btn btn-ghost" onClick={exportCsv}><Icon name="download" /> Exporter (CSV)</button>}
      </div>
      {adding && <ExpenseForm flow={adding} defaultDate={p.kind === 'day' ? p.date : ymd()} onClose={() => setAdding(null)} />}
      {open && <ExpenseSheet e={open} cancel={all.find((x) => x.cancelOf === open.id)} onClose={() => setOpen(null)} />}
      {print && <PrintDialog title="Imprimer les dépenses" docs={[{ key: 'd', label: 'Dépenses', build: doc }]} onClose={() => setPrint(false)} />}
    </div>
  );
}

function ExpenseForm({ flow: initialFlow, defaultDate, onClose }: { flow: Flow; defaultDate: string; onClose: () => void }) {
  const c = useCompany();
  const can = useCan();
  const monthly = can('expenses.monthly');
  const imps = IMPUTATIONS.filter((i) => monthly || i.value !== 'month');
  const cats = useTable<Category>('expenseCategories').filter((x) => x.active && (monthly || x.imputation !== 'month')).sort((a, b) => a.order - b.order);
  const menuTypes = useTable<MenuType>('menuTypes').filter((t) => t.active).sort((a, b) => a.order - b.order);
  const menuItems = useTable<MenuItem>('menuItems').filter((i) => i.active).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'fr'));
  const groups = useTable<DishGroup>('dishGroups').filter((g) => g.active).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const [destSel, setDestSel] = useState('');
  const [newCat, setNewCat] = useState(false);
  const empty = (flow: Flow): ExpenseInput => ({ flow, date: defaultDate, time: nowTime(), categoryId: '', destination: '', destItem: '', description: '', qty: 1, unit: 'pièce', unitPrice: null, imputation: 'day', paidBy: 'cash' });
  const [x, setX] = useState<ExpenseInput>(empty(initialFlow));
  const [qtyTxt, setQtyTxt] = useState('1');
  const [k, setK] = useState(0);
  const a = useAction();
  const set = (patch: Partial<ExpenseInput>) => setX({ ...x, ...patch });
  const mine = cats.filter((cc) => cc.flow === x.flow);
  // Charge du mois (1.8.7) : un seul champ « Montant » ; quantité 1 et unité vide à l'enregistrement.
  const monthMode = isMonthlyCharge(x);
  const total = monthMode ? x.unitPrice ?? 0 : x.qty && x.unitPrice ? lineTotal(x.qty, x.unitPrice) : 0;
  const prevMonth = useRef(monthMode);
  useLayoutEffect(() => {
    if (prevMonth.current === monthMode) return;
    prevMonth.current = monthMode;
    // Le montant déjà calculé est gardé d'un mode à l'autre (quantité × prix ↔ montant).
    if (monthMode) setX((p) => ({ ...p, unitPrice: p.qty && p.unitPrice ? lineTotal(p.qty, p.unitPrice) : p.unitPrice }));
    else { setX((p) => ({ ...p, qty: 1, unit: p.unit || 'pièce' })); setQtyTxt('1'); }
    setK((n) => n + 1);
  }, [monthMode]);
  const submit = (again: boolean) => a.run(async () => {
    await addExpense(x);
    toast(x.flow === 'expense' ? 'Dépense enregistrée' : 'Recette enregistrée');
    if (again) { setX({ ...empty(x.flow), date: x.date, paidBy: x.paidBy }); setDestSel(''); setQtyTxt('1'); setK(k + 1); } else onClose();
  });
  return (
    <Sheet title={x.flow === 'expense' ? 'Nouvelle dépense' : 'Nouvelle recette diverse'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
        <Segmented label="Type d’opération" value={x.flow} onChange={(f) => setX({ ...x, flow: f, categoryId: '' })} options={[{ value: 'expense', label: 'Dépense' }, { value: 'income', label: 'Recette diverse' }]} />
        <div className="grid2 tight">
          <TextInput label="Date" type="date" value={x.date} onChange={(e) => set({ date: e.target.value })} required />
          <TextInput label="Heure" type="time" value={x.time} onChange={(e) => set({ time: e.target.value })} required />
        </div>
        <Select label="Catégorie" value={newCat ? '__new' : x.categoryId} required onChange={(e) => { if (e.target.value === '__new') { setNewCat(true); return; } setNewCat(false); const cc = mine.find((y) => y.id === e.target.value); set({ categoryId: e.target.value, imputation: cc?.imputation ?? x.imputation }); }}
          options={[{ value: '', label: 'Choisir…' }, ...mine.map((y) => ({ value: y.id, label: y.name })), ...(canCreateCategory() ? [{ value: '__new', label: '+ Nouvelle catégorie…' }] : [])]} />
        {newCat && <NewCategoryInline flow={x.flow} monthly={monthly} onCancel={() => setNewCat(false)}
          onPicked={(cc) => { setNewCat(false); setX((p) => ({ ...p, flow: cc.flow, categoryId: cc.id, imputation: cc.flow === 'expense' ? cc.imputation : p.imputation, ...(cc.flow !== p.flow ? { paidBy: 'cash' as PaidBy } : {}) })); }} />}
        {x.flow === 'expense' && <DestinationField types={menuTypes} items={menuItems} groups={groups} value={destSel} picked={x.destItems ?? []} groupName={x.destGroup ?? ''}
          onChange={(v) => {
            setDestSel(v);
            if (v.startsWith('i:')) set({ destItem: v.slice(2), destination: '', destItems: undefined, destGroup: undefined });
            else if (v.startsWith('t:')) set({ destination: v.slice(2), destItem: '', destItems: undefined, destGroup: undefined });
            else if (v.startsWith('g:')) { const g = groups.find((y) => y.id === v.slice(2)); set({ destination: '', destItem: '', destItems: [...(g?.itemIds ?? [])], destGroup: g?.name ?? '' }); }
            else if (v === 'm') set({ destination: '', destItem: '', destItems: x.destItems ?? [], destGroup: '' });
            else set({ destination: '', destItem: '', destItems: undefined, destGroup: undefined });
          }}
          onPick={(ids) => set({ destItems: ids })} onGroupName={(n) => set({ destGroup: n })}
          onSaveGroup={() => a.run(async () => { const g = await saveDishGroup({ name: x.destGroup ?? '', itemIds: x.destItems ?? [] }); setDestSel('g:' + g.id); toast(`Groupe « ${g.name} » enregistré`); })} />}
        {x.flow === 'income' && <p className="small muted" data-testid="income-help">« Autres recettes » : vraies recettes hors menu, par exemple vente de bouteilles vides, de sacs ou d’huile usagée. N’y mettez <strong>ni le fonds de caisse, ni l’argent apporté par le propriétaire</strong> : utilisez « Apport du propriétaire » (Caisse du jour ou Versements).</p>}
        <TextInput label="Description" value={x.description} onChange={(e) => set({ description: e.target.value })} placeholder={monthMode ? 'Ex. : loyer de décembre, ou salaires : Rasoa, Hery' : x.flow === 'expense' ? 'Ex. : viande de porc pour henakisoa' : 'Ex. : vente de sacs vides'} />
        {x.flow === 'income' && looksLikeContribution(x.description) && <Notice kind="warn"><span data-testid="income-contribution-hint">Cela ressemble à de l’argent mis dans la caisse par le propriétaire. Ce n’est pas une recette : utilisez plutôt « Apport du propriétaire »{' '}<a className="link inline" href={`#/caisse-du-jour?jour=${x.date}`}>dans la Caisse du jour du {frDate(x.date + 'T12:00:00')}</a>.</span></Notice>}
        {monthMode ? (
          <MoneyField key={'m' + k} label="Montant (Ar)" data-testid="expense-amount" value={x.unitPrice} onChange={(v) => set({ unitPrice: v })} required />
        ) : <div className="grid3">
          <TextInput label="Quantité" inputMode="decimal" value={qtyTxt} onChange={(e) => { setQtyTxt(e.target.value); set({ qty: parseNumber(e.target.value) }); }} required />
          <TextInput label="Unité" list="units" value={x.unit} onChange={(e) => set({ unit: e.target.value })} />
          <MoneyField key={k} label="Prix unitaire (Ar)" value={x.unitPrice} onChange={(v) => set({ unitPrice: v })} required />
        </div>}
        <datalist id="units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        {!monthMode && <div className="cart-total"><span>Montant total</span><strong data-testid="expense-total">{money(total, c.currency)}</strong></div>}
        {x.flow === 'expense' && (
          <div className="stack-s">
            <strong>Cette dépense concerne</strong>
            <Segmented label="Imputation" value={x.imputation} onChange={(v) => set({ imputation: v })} options={imps.map((i) => ({ value: i.value, label: i.label }))} />
            <span className="field-hint">{IMPUTATIONS.find((i) => i.value === x.imputation)?.hint}</span>
            <p className="small imputation-reminder" data-testid="imputation-reminder"><strong>Rappel :</strong> choisissez la période que l’achat sert à couvrir. Par exemple, du charbon acheté pour toute la semaine → <strong>De la semaine</strong> : sa charge est répartie entre les jours de la semaine (du lundi au dimanche) selon les ventes de chaque jour.{monthly && <> Le loyer → <strong>Du mois</strong>.</>} La viande du jour → <strong>Du jour</strong>.</p>
            <p className="small muted" data-testid="imputation-example"><strong>Exemple :</strong> lundi, 40 kg de henakisoa × 18 000 Ar = 720 000 Ar, et vendredi 10 kg de plus (180 000 Ar), tous deux « De la semaine », destination « Plats au porc ». Les 900 000 Ar sont répartis entre les 7 jours (lundi → dimanche) selon les ventes encaissées de chaque jour, et entre les plats au porc selon leurs ventes. La caisse sort l’argent en entier le jour de l’achat. Tant que la semaine n’est pas finie, la part d’un jour est « provisoire ». Un achat compte toujours dans la semaine de sa date : <strong>faites les achats de la semaine à partir du lundi</strong>.</p>
          </div>
        )}
        <strong>{x.flow === 'expense' ? 'Payé par' : 'Argent reçu'}</strong>
        <Segmented label={x.flow === 'expense' ? 'Payé par' : 'Argent reçu'} value={x.paidBy} onChange={(v) => set({ paidBy: v })} options={(x.flow === 'expense' ? PAID_BY : RECEIVED_BY).filter((o) => o.value !== 'admin' || canPayAsAdmin()).map((o) => ({ value: o.value, label: o.label }))} />
        <span className="field-hint" data-testid="paidby-hint">{x.paidBy === 'cash' ? 'L’argent sort de la caisse tenue par la Gérante : il compte dans la Caisse du jour.' : x.paidBy === 'admin' ? 'Payé par l’Administrateur avec l’argent que la Gérante lui remet à chaque clôture : ne touche pas la Caisse du jour, se déduit de l’argent à verser au grand patron (page Versements).' : 'Payé par le propriétaire avec son propre argent, hors restaurant : ne touche ni la caisse ni l’argent à verser, mais compte bien dans les charges.'}</span>
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end">
          <button type="button" className="btn btn-ghost" disabled={a.busy} onClick={() => submit(true)}>Enregistrer et saisir une autre</button>
          <button className="btn btn-primary" disabled={a.busy}>Enregistrer</button>
        </div>
      </form>
    </Sheet>
  );
}

/** Destination d'un achat : plusieurs plats (ou un groupe enregistré), un plat précis, un type de menu, ou aucune (Général). */
function DestinationField({ types, items, groups, value, picked, groupName, onChange, onPick, onGroupName, onSaveGroup }: {
  types: MenuType[]; items: MenuItem[]; groups: DishGroup[]; value: string; picked: string[]; groupName: string;
  onChange: (v: string) => void; onPick: (ids: string[]) => void; onGroupName: (n: string) => void; onSaveGroup: () => void;
}) {
  const multi = value === 'm' || value.startsWith('g:');
  const lvl = multi ? 'multi' : value.startsWith('i:') ? 'item' : value.startsWith('t:') ? 'type' : 'general';
  const g = value.startsWith('g:') ? groups.find((y) => y.id === value.slice(2)) : undefined;
  const changed = !!g && (g.itemIds.length !== picked.length || g.itemIds.some((i) => !picked.includes(i)));
  return (
    <div className="field">
      <label htmlFor="exp-dest">Destination de l’achat (facultatif)</label>
      <select id="exp-dest" className="input" data-testid="expense-dest" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Général (pour tout le restaurant)</option>
        <option value="m">Plusieurs plats… (à cocher)</option>
        {groups.length > 0 && <optgroup label="Groupes de plats enregistrés">{groups.map((y) => <option key={y.id} value={'g:' + y.id}>{y.name} ({y.itemIds.length} plats)</option>)}</optgroup>}
        <optgroup label="Un type de menu (réparti entre ses plats)">{types.map((t) => <option key={t.id} value={'t:' + t.id}>{t.name}</option>)}</optgroup>
        {types.map((t) => { const l = items.filter((i) => i.typeId === t.id); return l.length ? <optgroup key={t.id} label={`Un plat précis · ${t.name}`}>{l.map((i) => <option key={i.id} value={'i:' + i.id}>{i.name}</option>)}</optgroup> : null; })}
      </select>
      <div className="field-hint" data-testid="expense-dest-help">{lvl === 'multi' ? 'Plusieurs plats : la charge est répartie entre ces plats seulement, au prorata de leurs ventes sur la période d’imputation (ex. henakisoa → les plats au porc).'
        : lvl === 'item' ? 'Plat précis : l’achat est déduit des ventes de ce plat seulement (ex. vorona et henakisoa → « Vorona sy henakisoa »).'
        : lvl === 'type' ? 'Type de menu : l’achat est réparti entre les plats de ce type, au prorata de leurs ventes (ex. riz, tomates → « VARY SY LAOKA »).'
        : 'Général : réparti entre tous les plats au prorata de leurs ventes (charbon, huile, sel, emballages, loyer…).'}</div>
      {multi && (
        <div className="dest-multi" data-testid="dest-multi">
          {types.map((t) => { const l = items.filter((i) => i.typeId === t.id); return l.length ? (
            <div key={t.id} className="dest-type"><div className="small muted">{t.name}</div>
              <div className="dest-items">{l.map((i) => (
                <label key={i.id} className={`chip-check ${picked.includes(i.id) ? 'on' : ''}`}><input type="checkbox" data-testid="dest-item" data-name={i.name} checked={picked.includes(i.id)} onChange={(e) => onPick(e.target.checked ? [...picked, i.id] : picked.filter((p) => p !== i.id))} /> {i.name}</label>
              ))}</div></div>) : null; })}
          <div className="small" data-testid="dest-picked">{picked.length} plat{picked.length > 1 ? 's' : ''} choisi{picked.length > 1 ? 's' : ''}</div>
          <div className="row-wrap dest-group-save">
            <input className="input" aria-label="Nom du groupe" data-testid="dest-group-name" placeholder="Nom du groupe, ex. : Plats au porc" value={groupName} onChange={(e) => onGroupName(e.target.value)} />
            <button type="button" className="btn btn-ghost btn-sm" data-testid="dest-group-save" disabled={picked.length < 2 || !groupName.trim() || (!!g && !changed && g.name === groupName.trim())} onClick={onSaveGroup}>{g ? 'Mettre à jour le groupe' : 'Enregistrer ce groupe'}</button>
          </div>
          <div className="small muted">Un groupe enregistré se choisit ensuite dans la liste, sans recocher les plats.</div>
        </div>
      )}
    </div>
  );
}

function ExpenseSheet({ e, cancel, onClose }: { e: Expense; cancel?: Expense; onClose: () => void }) {
  const c = useCompany();
  const can = useCan();
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const a = useAction();
  const rows: [string, string][] = [
    ['Date', `${frDate(e.date + 'T12:00:00')} à ${e.time}`], ['Catégorie', e.categoryName], ['Destination', destLabel(e)], ['Description', e.description || '—'],
    ...(amountOnly(e) ? [] : [['Quantité', `${String(e.qty).replace('.', ',')} ${e.unit}`], ['Prix unitaire', money(e.unitPrice, c.currency)]] as [string, string][]), ['Montant', money(e.total, c.currency)],
    ['Concerne', e.flow === 'expense' ? IMPUTATIONS.find((i) => i.value === e.imputation)!.label.toLowerCase() : '—'], [e.flow === 'expense' ? 'Payé par' : 'Argent', ((e.flow === 'expense' ? PAID_BY : RECEIVED_BY).find((o) => o.value === e.paidBy)?.label ?? e.paidBy)], ['Saisi par', e.byName ?? '—'],
  ];
  return (
    <Sheet title={e.flow === 'expense' ? 'Dépense' : 'Recette diverse'} onClose={onClose}>
      {cancel && <Notice kind="error">Opération annulée par {cancel.byName} · motif : {cancel.reason}</Notice>}
      <dl className="dl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {!cancel && canPayAsAdmin() && <PaidByFix e={e} onDone={onClose} />}
      {!cancel && can(perm('expenses', 'delete')) && (asking ? (
        <form className="stack" onSubmit={(ev) => { ev.preventDefault(); a.run(async () => { await cancelExpense(e.id, reason); toast('Opération annulée'); onClose(); }); }}>
          <TextInput label="Motif de l’annulation" value={reason} onChange={(ev) => setReason(ev.target.value)} required autoFocus placeholder="Ex. : erreur de prix, saisie en double" />
          {a.error && <div className="field-error" role="alert">{a.error}</div>}
          <div className="row-end"><button type="button" className="btn btn-ghost" onClick={() => setAsking(false)}>Retour</button><button className="btn btn-primary danger-fill" disabled={a.busy}>Confirmer l’annulation</button></div>
        </form>
      ) : <div className="row-end"><button className="btn btn-ghost danger" onClick={() => setAsking(true)}>Annuler cette opération</button></div>)}
      {!cancel && !can(perm('expenses', 'delete')) && <p className="small muted">Une erreur ? Demandez à un responsable d’annuler cette opération, puis saisissez-la à nouveau.</p>}
    </Sheet>
  );
}

function Categories() {
  const can = useCan();
  const monthly = can('expenses.monthly');
  const cats = useTable<Category>('expenseCategories').filter((x) => monthly || x.imputation !== 'month').sort((a, b) => a.order - b.order);
  const [edit, setEdit] = useState<Category | 'new' | null>(null);
  const editable = can(perm('expenses', 'edit'));
  const group = (flow: Flow, imp?: Imputation) => cats.filter((x) => x.flow === flow && (!imp || x.imputation === imp));
  const section = (title: string, list: Category[]) => (
    <Card title={title} key={title}>
      <div className="list">
        {list.length === 0 && <div className="empty">Aucune catégorie.</div>}
        {list.map((x) => (
          <div key={x.id} className={`list-item static ${x.active ? '' : 'off'}`}>
            <div className="li-main"><div className="li-title">{x.name} {x.mergedInto ? <Badge kind="err">Fusionnée</Badge> : !x.active && <Badge kind="err">Désactivée</Badge>}</div>
              {(x.createdByName || x.mergedInto) && <div className="li-sub" data-testid="cat-origin">{x.createdByName ? `Créée par ${x.createdByName} en saisissant un achat` : ''}{x.mergedInto ? `${x.createdByName ? ' · ' : ''}fusionnée dans « ${cats.find((y) => y.id === x.mergedInto)?.name ?? '?'} »` : ''}</div>}</div>
            {editable && <button className="btn btn-ghost btn-sm" onClick={() => setEdit(x)}>Modifier</button>}
          </div>
        ))}
      </div>
    </Card>
  );
  return (
    <div className="stack">
      <div className="row-between"><p className="muted">Les catégories sont entièrement personnalisables. Chacune propose une imputation par défaut, modifiable à chaque saisie.</p>
        {editable && <button className="btn btn-primary" onClick={() => setEdit('new')}>+ Ajouter une catégorie</button>}</div>
      <div className="grid2">
        {section('Achats du jour', group('expense', 'day'))}
        {section('Achats de la semaine', group('expense', 'week'))}
        {monthly && section('Charges du mois', group('expense', 'month'))}
        {section('Recettes diverses', group('income'))}
      </div>
      {edit && <CategoryForm cat={edit === 'new' ? undefined : edit} monthly={monthly} others={cats} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** Création d'une catégorie sur place, sans quitter la saisie de l'achat (1.7.8). */
function NewCategoryInline({ flow: flow0, monthly, onPicked, onCancel }: { flow: Flow; monthly: boolean; onPicked: (c: Category) => void; onCancel: () => void }) {
  const all = useTable<Category>('expenseCategories');
  const [name, setName] = useState('');
  const [flow, setFlow] = useState<Flow>(flow0);
  const [imp, setImp] = useState<Imputation>('day');
  const a = useAction();
  const similar = useMemo(() => similarCategories(name, flow, all).slice(0, 4), [name, flow, all]);
  const exact = similar.find((c) => normCat(c.name) === normCat(name));
  const create = () => a.run(async () => { const c = await createCategory({ name, flow, imputation: imp }); toast(`Catégorie « ${c.name} » créée et choisie`); onPicked(c); });
  const use = (c: Category) => { const into = c.mergedInto ? all.find((y) => y.id === c.mergedInto) : undefined; const pick = into?.active ? into : c; if (!pick.active) return; onPicked(pick); };
  return (
    <div className="card-sub stack-s new-cat" data-testid="new-category" role="group" aria-label="Nouvelle catégorie">
      <strong>Nouvelle catégorie</strong>
      <TextInput label="Nom de la nouvelle catégorie" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="Ex. : Fruits pour les jus"
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (name.trim() && !exact) create(); } }} />
      <Segmented label="Type de catégorie" value={flow} onChange={setFlow} options={[{ value: 'expense', label: 'Dépense' }, { value: 'income', label: 'Recette' }]} />
      {flow === 'expense' && <Segmented label="Imputation par défaut" value={imp} onChange={setImp} options={IMPUTATIONS.filter((i) => monthly || i.value !== 'month').map((i) => ({ value: i.value, label: i.label }))} />}
      {flow === 'expense' && !monthly && <span className="field-hint">Du jour ou de la semaine. Les charges du mois (salaires, loyer, JIRAMA…) sont créées par l’Administrateur.</span>}
      {similar.length > 0 && <Notice kind={exact ? 'warn' : 'info'}><span data-testid="new-cat-similar">{exact ? 'Cette catégorie existe déjà :' : 'Une catégorie qui ressemble existe déjà :'}{' '}
        {similar.map((c) => <button key={c.id} type="button" className="chip" data-testid="new-cat-use" disabled={!c.active && !c.mergedInto} onClick={() => use(c)}>Utiliser « {c.name} »{!c.active && !c.mergedInto ? ' (désactivée)' : ''}</button>)}</span></Notice>}
      {a.error && <div className="field-error" role="alert">{a.error}</div>}
      <div className="row-end">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Annuler</button>
        <button type="button" className="btn btn-primary btn-sm" data-testid="new-cat-create" disabled={a.busy || !name.trim() || !!exact} onClick={create}>{similar.length ? 'Créer quand même' : 'Créer'} « {name.trim() || '…'} »</button>
      </div>
    </div>
  );
}

function CategoryForm({ cat, monthly, others, onClose }: { cat?: Category; monthly: boolean; others: Category[]; onClose: () => void }) {
  const [into, setInto] = useState('');
  const m = useAction();
  const targets = cat ? others.filter((y) => y.id !== cat.id && y.flow === cat.flow && y.active) : [];
  const [name, setName] = useState(cat?.name ?? '');
  const [flow, setFlow] = useState<Flow>(cat?.flow ?? 'expense');
  const [imp, setImp] = useState<Imputation>(cat?.imputation ?? 'day');
  const [active, setActive] = useState(cat?.active ?? true);
  const a = useAction();
  return (
    <Sheet title={cat ? 'Modifier la catégorie' : 'Nouvelle catégorie'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await saveCategory({ id: cat?.id, name, flow, imputation: imp, active }); toast('Catégorie enregistrée'); onClose(); }); }}>
        <TextInput label="Nom de la catégorie" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex. : Fruits pour les jus" />
        <Segmented label="Type" value={flow} onChange={setFlow} options={[{ value: 'expense', label: 'Dépense' }, { value: 'income', label: 'Recette diverse' }]} />
        {flow === 'expense' && <><strong>Imputation proposée</strong><Segmented label="Imputation proposée" value={imp} onChange={setImp} options={IMPUTATIONS.filter((i) => monthly || i.value !== 'month').map((i) => ({ value: i.value, label: i.label }))} /></>}
        {cat && <Toggle label="Catégorie active" checked={active} onChange={setActive} hint="Une catégorie désactivée n’est plus proposée, mais l’historique est conservé." />}
        {cat && cat.active && targets.length > 0 && <div className="card-sub stack-s" data-testid="cat-merge"><strong>Fusionner dans une autre catégorie</strong>
          <span className="field-hint">Par exemple une catégorie créée en double par la Gérante. Elle ne sera plus proposée ; les achats déjà saisis gardent leur nom et ne changent pas.</span>
          <Select label="Remplacée par" value={into} onChange={(e) => setInto(e.target.value)} options={[{ value: '', label: 'Choisir…' }, ...targets.map((y) => ({ value: y.id, label: y.name }))]} />
          {m.error && <div className="field-error" role="alert">{m.error}</div>}
          <div className="row-end"><button type="button" className="btn btn-ghost btn-sm" data-testid="cat-merge-save" disabled={!into || m.busy} onClick={() => m.run(async () => { await mergeCategory(cat.id, into); toast('Catégories fusionnées'); onClose(); })}>Fusionner</button></div></div>}
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" disabled={a.busy}>Enregistrer</button></div>
      </form>
    </Sheet>
  );
}

/** Une « recette » qui ressemble à un apport du propriétaire ou au fonds de caisse (à saisir ailleurs). */
export const looksLikeContribution = (t: string) => /\b(apport|propri[ée]taire|patron|boss|fonds de caisse|fond de caisse|renflou|d[ée]pannage|avance du|pr[êe]t du|mis(e)? dans la caisse|remis en caisse|monnaie de d[ée]part)/i.test(t.normalize('NFC'));

/** Corriger « Payé par » (Administrateur) : ex. un ancien achat « Propriétaire » qu'il a payé lui-même. Noté au journal. */
function PaidByFix({ e, onDone }: { e: Expense; onDone: () => void }) {
  const [to, setTo] = useState<PaidBy>(e.paidBy);
  const a = useAction();
  const opts = e.flow === 'expense' ? PAID_BY : RECEIVED_BY;
  return (
    <form className="stack-s paidby-fix" data-testid="paidby-fix" onSubmit={(ev) => { ev.preventDefault(); a.run(async () => { await changePaidBy(e.id, to); toast('« Payé par » corrigé (noté au journal)'); onDone(); }); }}>
      <Select label={e.flow === 'expense' ? 'Corriger « Payé par »' : 'Corriger « Argent reçu »'} value={to} onChange={(ev) => setTo(ev.target.value as PaidBy)} options={opts.map((o) => ({ value: o.value, label: o.label }))} />
      {a.error && <div className="field-error" role="alert">{a.error}</div>}
      <div className="row-end"><button className="btn btn-ghost" data-testid="paidby-fix-save" disabled={a.busy || to === e.paidBy}>Enregistrer la correction</button></div>
    </form>
  );
}
