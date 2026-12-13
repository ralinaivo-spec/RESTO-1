// Achats et dépenses : saisie rapide, liste par période, totaux, annulation, catégories personnalisables.
import { useMemo, useState } from 'react';
import { useCan } from '../lib/auth';
import { useTable } from '../lib/db';
import { frDate, lineTotal, money, parseNumber, ymd } from '../lib/format';
import { toCsv } from '../lib/csv';
import { perm } from '../lib/permissions';
import { summaryDoc } from '../lib/print';
import {
  addExpense, cancelExpense, cancelledIds, IMPUTATIONS, PAID_BY, RECEIVED_BY, saveCategory, totals,
  type Category, type Expense, type ExpenseInput, type Flow, type Imputation, type PaidBy,
} from '../lib/expenses';
import type { MenuType } from '../lib/menus';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, Segmented, Select, Sheet, TextInput, Toggle, download, toast, useAction } from '../ui/kit';
import { PeriodPicker, usePeriod } from '../ui/period';
import { PrintDialog } from '../ui/print';
import { MoneyField } from './Menus';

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
  const all = useTable<Expense>('expenses');
  const cats = useTable<Category>('expenseCategories');
  const [flow, setFlow] = useState<'' | Flow>('');
  const [cat, setCat] = useState('');
  const [paid, setPaid] = useState<'' | PaidBy>('');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<Flow | null>(null);
  const [open, setOpen] = useState<Expense | null>(null);
  const [print, setPrint] = useState(false);
  const cancelled = cancelledIds(all);
  const inPeriod = all.filter((e) => e.date >= p.range.from && e.date <= p.range.to);
  const t = useMemo(() => totals(all, p.range), [all, p.range.from, p.range.to]);
  const list = inPeriod.filter((e) => !e.cancelOf && (!flow || e.flow === flow) && (!cat || e.categoryId === cat) && (!paid || e.paidBy === paid)
    && (!q || `${e.categoryName} ${e.description} ${e.destinationName ?? ''} ${e.byName ?? ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const shownTotal = list.filter((e) => !cancelled.has(e.id)).reduce((s, e) => s + (e.flow === 'expense' ? e.total : 0), 0);

  const exportCsv = () => {
    const head = ['Date', 'Heure', 'Type', 'Catégorie', 'Destination', 'Description', 'Quantité', 'Unité', 'Prix unitaire', 'Montant', 'Imputation', 'Payé par', 'Saisi par', 'Statut', 'Motif annulation'];
    const rows = inPeriod.filter((e) => !e.cancelOf).map((e) => [e.date, e.time, e.flow === 'expense' ? 'Dépense' : 'Recette', e.categoryName, e.destinationName ?? '', e.description, String(e.qty).replace('.', ','), e.unit, e.unitPrice, e.total,
      IMP_LABEL[e.imputation], e.paidBy === 'cash' ? 'Caisse' : 'Propriétaire', e.byName ?? '', cancelled.has(e.id) ? 'Annulée' : 'Valide', all.find((x) => x.cancelOf === e.id)?.reason ?? '']);
    download(toCsv([head, ...rows]), `depenses-${p.range.from}_${p.range.to}.csv`);
  };
  const doc = () => summaryDoc(c, 'ACHATS ET DÉPENSES', p.label, [
    { title: 'Totaux', rows: [['Dépenses', money(t.expenses, c.currency)], ['  dont caisse', money(t.byCash, c.currency)], ['  dont propriétaire', money(t.byOwner, c.currency)], ['Recettes diverses', money(t.income, c.currency)]] },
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
      <div className="kpis">
        <div className="kpi"><span>Dépenses payées</span><strong data-testid="kpi-expenses">{money(t.expenses, c.currency)}</strong></div>
        <div className="kpi"><span>dont par la caisse</span><strong data-testid="kpi-cash">{money(t.byCash, c.currency)}</strong></div>
        <div className="kpi"><span>dont par le propriétaire</span><strong>{money(t.byOwner, c.currency)}</strong></div>
        <div className="kpi"><span>Charges imputées à la période</span><strong data-testid="kpi-imputed">{money(t.imputed, c.currency)}</strong><small className="muted">avec la part des achats de la semaine et des charges du mois</small></div>
        <div className="kpi"><span>Recettes diverses</span><strong>{money(t.income, c.currency)}</strong></div>
      </div>
      <div className="filters">
        <Select label="Type" value={flow} onChange={(e) => setFlow(e.target.value as any)} options={[{ value: '', label: 'Tout' }, { value: 'expense', label: 'Dépenses' }, { value: 'income', label: 'Recettes diverses' }]} />
        <Select label="Catégorie" value={cat} onChange={(e) => setCat(e.target.value)} options={[{ value: '', label: 'Toutes' }, ...cats.slice().sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((x) => ({ value: x.id, label: x.name }))]} />
        <Select label="Payé par" value={paid} onChange={(e) => setPaid(e.target.value as any)} options={[{ value: '', label: 'Tous' }, { value: 'cash', label: 'Caisse' }, { value: 'owner', label: 'Propriétaire' }]} />
        <TextInput label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Description, catégorie…" />
      </div>
      <Card>
        <div className="list" data-testid="expense-list">
          {list.length === 0 && <div className="empty">Aucune opération sur cette période.</div>}
          {list.map((e) => {
            const off = cancelled.has(e.id);
            return (
              <button key={e.id} className={`list-item ${off ? 'off' : ''}`} onClick={() => setOpen(e)}>
                <div className="li-main">
                  <div className="li-title">{e.categoryName}{e.description ? ` · ${e.description}` : ''} {e.flow === 'income' && <Badge kind="ok">Recette</Badge>} {off && <Badge kind="err">Annulée</Badge>}</div>
                  <div className="li-sub">{frDate(e.date + 'T12:00:00')} {e.time} · {String(e.qty).replace('.', ',')} {e.unit} × {money(e.unitPrice, c.currency)} · {IMP_LABEL[e.imputation]} · {e.paidBy === 'cash' ? 'caisse' : 'propriétaire'}{e.destinationName ? ` · ${e.destinationName}` : ''}</div>
                </div>
                <strong className="num">{e.flow === 'income' ? '+' : ''}{money(e.total, c.currency)}</strong>
              </button>
            );
          })}
        </div>
        {list.length > 0 && <div className="list-foot"><span className="muted">{list.length} opération(s)</span><strong>Dépenses affichées : {money(shownTotal, c.currency)}</strong></div>}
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
  const cats = useTable<Category>('expenseCategories').filter((x) => x.active).sort((a, b) => a.order - b.order);
  const menuTypes = useTable<MenuType>('menuTypes').filter((t) => t.active).sort((a, b) => a.order - b.order);
  const empty = (flow: Flow): ExpenseInput => ({ flow, date: defaultDate, time: nowTime(), categoryId: '', destination: '', description: '', qty: 1, unit: 'pièce', unitPrice: null, imputation: 'day', paidBy: 'cash' });
  const [x, setX] = useState<ExpenseInput>(empty(initialFlow));
  const [qtyTxt, setQtyTxt] = useState('1');
  const [k, setK] = useState(0);
  const a = useAction();
  const set = (patch: Partial<ExpenseInput>) => setX({ ...x, ...patch });
  const mine = cats.filter((cc) => cc.flow === x.flow);
  const total = x.qty && x.unitPrice ? lineTotal(x.qty, x.unitPrice) : 0;
  const submit = (again: boolean) => a.run(async () => {
    await addExpense(x);
    toast(x.flow === 'expense' ? 'Dépense enregistrée' : 'Recette enregistrée');
    if (again) { setX({ ...empty(x.flow), date: x.date, paidBy: x.paidBy }); setQtyTxt('1'); setK(k + 1); } else onClose();
  });
  return (
    <Sheet title={x.flow === 'expense' ? 'Nouvelle dépense' : 'Nouvelle recette diverse'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
        <Segmented label="Type d’opération" value={x.flow} onChange={(f) => setX({ ...x, flow: f, categoryId: '' })} options={[{ value: 'expense', label: 'Dépense' }, { value: 'income', label: 'Recette diverse' }]} />
        <div className="grid2 tight">
          <TextInput label="Date" type="date" value={x.date} onChange={(e) => set({ date: e.target.value })} required />
          <TextInput label="Heure" type="time" value={x.time} onChange={(e) => set({ time: e.target.value })} required />
        </div>
        <Select label="Catégorie" value={x.categoryId} required onChange={(e) => { const cc = mine.find((y) => y.id === e.target.value); set({ categoryId: e.target.value, imputation: cc?.imputation ?? x.imputation }); }}
          options={[{ value: '', label: 'Choisir…' }, ...mine.map((y) => ({ value: y.id, label: y.name }))]} />
        {x.flow === 'expense' && menuTypes.length > 0 && <Select label="Destination (facultatif)" value={x.destination ?? ''} onChange={(e) => set({ destination: e.target.value })} options={[{ value: '', label: 'Général' }, ...menuTypes.map((t) => ({ value: t.id, label: t.name }))]} />}
        {x.flow === 'income' && <p className="small muted" data-testid="income-help">« Autres recettes » : vraies recettes hors menu, par exemple vente de bouteilles vides, de sacs ou d’huile usagée. N’y mettez <strong>ni le fonds de caisse, ni l’argent apporté par le propriétaire</strong> : utilisez « Apport du propriétaire » (Caisse du jour ou Versements).</p>}
        <TextInput label="Description" value={x.description} onChange={(e) => set({ description: e.target.value })} placeholder={x.flow === 'expense' ? 'Ex. : viande de porc pour henakisoa' : 'Ex. : vente de sacs vides'} />
        {x.flow === 'income' && looksLikeContribution(x.description) && <Notice kind="warn"><span data-testid="income-contribution-hint">Cela ressemble à de l’argent mis dans la caisse par le propriétaire. Ce n’est pas une recette : utilisez plutôt « Apport du propriétaire »{' '}<a className="link inline" href={`#/caisse-du-jour?jour=${x.date}`}>dans la Caisse du jour du {frDate(x.date + 'T12:00:00')}</a>.</span></Notice>}
        <div className="grid3">
          <TextInput label="Quantité" inputMode="decimal" value={qtyTxt} onChange={(e) => { setQtyTxt(e.target.value); set({ qty: parseNumber(e.target.value) }); }} required />
          <TextInput label="Unité" list="units" value={x.unit} onChange={(e) => set({ unit: e.target.value })} />
          <MoneyField key={k} label="Prix unitaire (Ar)" value={x.unitPrice} onChange={(v) => set({ unitPrice: v })} required />
        </div>
        <datalist id="units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        <div className="cart-total"><span>Montant total</span><strong data-testid="expense-total">{money(total, c.currency)}</strong></div>
        {x.flow === 'expense' && (
          <div className="stack-s">
            <strong>Cette dépense concerne</strong>
            <Segmented label="Imputation" value={x.imputation} onChange={(v) => set({ imputation: v })} options={IMPUTATIONS.map((i) => ({ value: i.value, label: i.label }))} />
            <span className="field-hint">{IMPUTATIONS.find((i) => i.value === x.imputation)?.hint}</span>
          </div>
        )}
        <Segmented label={x.flow === 'expense' ? 'Payé par' : 'Argent reçu'} value={x.paidBy} onChange={(v) => set({ paidBy: v })} options={(x.flow === 'expense' ? PAID_BY : RECEIVED_BY).map((o) => ({ value: o.value, label: o.label }))} />
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end">
          <button type="button" className="btn btn-ghost" disabled={a.busy} onClick={() => submit(true)}>Enregistrer et saisir une autre</button>
          <button className="btn btn-primary" disabled={a.busy}>Enregistrer</button>
        </div>
      </form>
    </Sheet>
  );
}

function ExpenseSheet({ e, cancel, onClose }: { e: Expense; cancel?: Expense; onClose: () => void }) {
  const c = useCompany();
  const can = useCan();
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const a = useAction();
  const rows: [string, string][] = [
    ['Date', `${frDate(e.date + 'T12:00:00')} à ${e.time}`], ['Catégorie', e.categoryName], ['Destination', e.destinationName || 'Général'], ['Description', e.description || '—'],
    ['Quantité', `${String(e.qty).replace('.', ',')} ${e.unit}`], ['Prix unitaire', money(e.unitPrice, c.currency)], ['Montant', money(e.total, c.currency)],
    ['Concerne', e.flow === 'expense' ? IMPUTATIONS.find((i) => i.value === e.imputation)!.label.toLowerCase() : '—'], [e.flow === 'expense' ? 'Payé par' : 'Argent', e.paidBy === 'cash' ? 'la caisse' : 'le propriétaire'], ['Saisi par', e.byName ?? '—'],
  ];
  return (
    <Sheet title={e.flow === 'expense' ? 'Dépense' : 'Recette diverse'} onClose={onClose}>
      {cancel && <Notice kind="error">Opération annulée par {cancel.byName} · motif : {cancel.reason}</Notice>}
      <dl className="dl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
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
  const cats = useTable<Category>('expenseCategories').slice().sort((a, b) => a.order - b.order);
  const [edit, setEdit] = useState<Category | 'new' | null>(null);
  const editable = can(perm('expenses', 'edit'));
  const group = (flow: Flow, imp?: Imputation) => cats.filter((x) => x.flow === flow && (!imp || x.imputation === imp));
  const section = (title: string, list: Category[]) => (
    <Card title={title} key={title}>
      <div className="list">
        {list.length === 0 && <div className="empty">Aucune catégorie.</div>}
        {list.map((x) => (
          <div key={x.id} className={`list-item static ${x.active ? '' : 'off'}`}>
            <div className="li-main"><div className="li-title">{x.name} {!x.active && <Badge kind="err">Désactivée</Badge>}</div></div>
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
        {section('Charges du mois', group('expense', 'month'))}
        {section('Recettes diverses', group('income'))}
      </div>
      {edit && <CategoryForm cat={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function CategoryForm({ cat, onClose }: { cat?: Category; onClose: () => void }) {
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
        {flow === 'expense' && <><strong>Imputation proposée</strong><Segmented label="Imputation proposée" value={imp} onChange={setImp} options={IMPUTATIONS.map((i) => ({ value: i.value, label: i.label }))} /></>}
        {cat && <Toggle label="Catégorie active" checked={active} onChange={setActive} hint="Une catégorie désactivée n’est plus proposée, mais l’historique est conservé." />}
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" disabled={a.busy}>Enregistrer</button></div>
      </form>
    </Sheet>
  );
}

/** Une « recette » qui ressemble à un apport du propriétaire ou au fonds de caisse (à saisir ailleurs). */
export const looksLikeContribution = (t: string) => /\b(apport|propri[ée]taire|patron|boss|fonds de caisse|fond de caisse|renflou|d[ée]pannage|avance du|pr[êe]t du|mis(e)? dans la caisse|remis en caisse|monnaie de d[ée]part)/i.test(t.normalize('NFC'));
