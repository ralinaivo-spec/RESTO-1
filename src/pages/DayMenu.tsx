// Menu du jour : la gérante coche les menus disponibles aujourd'hui et ajuste leur prix si besoin.
// Seuls ces menus apparaissent dans la caisse.
import { useEffect, useMemo, useState } from 'react';
import { useCan } from '../lib/auth';
import { useTable } from '../lib/db';
import { frDate, money, ymd } from '../lib/format';
import { carriedPrice, dayMenuId, previousDayMenu, saveDayMenu, sellable, type DayMenu, type MenuItem, type MenuType } from '../lib/menus';
import { perm } from '../lib/permissions';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Notice, TextInput, useAction } from '../ui/kit';
import { MoneyField } from './Menus';
import { DishPhoto } from '../ui/dish';

export function DayMenuPage() {
  const can = useCan();
  const c = useCompany();
  const [date, setDate] = useState(ymd());
  const menuTypes = useTable<MenuType>('menuTypes').filter((t) => t.active).sort((a, b) => a.order - b.order);
  const menuItems = useTable<MenuItem>('menuItems').filter((i) => i.active).sort((a, b) => a.order - b.order);
  const dayMenus = useTable<DayMenu>('dayMenus');
  const saved = dayMenus.find((m) => m.id === dayMenuId(date));
  const editable = can(perm('dayMenu', saved ? 'edit' : 'add'));
  const [sel, setSel] = useState<Map<string, number | null>>(new Map());
  const [dirty, setDirty] = useState(false);
  const [done, setDone] = useState<{ date: string; n: number } | null>(null);   // message après l'enregistrement
  const a = useAction();

  const reset = () => { setSel(new Map((saved?.lines ?? []).map((l) => [l.itemId, l.price]))); setDirty(false); };
  useEffect(reset, [date, saved?.updatedAt]);
  useEffect(() => { if (dirty) setDone(null); }, [dirty]);
  useEffect(() => setDone(null), [date]);
  const prev = useMemo(() => previousDayMenu(date, dayMenus), [date, dayMenus]);

  const toggle = (it: MenuItem, on: boolean) => { const m = new Map(sel); if (on) m.set(it.id, it.price || null); else m.delete(it.id); setSel(m); setDirty(true); };
  const setPrice = (id: string, p: number | null) => { const m = new Map(sel); m.set(id, p); setSel(m); setDirty(true); };
  const copyPrev = () => { if (!prev) return; setSel(new Map(prev.lines.filter((l) => menuItems.some((i) => i.id === l.itemId)).map((l) => [l.itemId, carriedPrice(l, menuItems.find((i) => i.id === l.itemId), prev.updatedAt)]))); setDirty(true); };
  const allOfType = (t: MenuType, on: boolean) => { const m = new Map(sel); menuItems.filter((i) => i.typeId === t.id).forEach((i) => (on ? m.set(i.id, m.get(i.id) ?? (i.price || null)) : m.delete(i.id))); setSel(m); setDirty(true); };

  // Seuls les plats visibles ici (actifs) sont enregistrés : la caisse propose exactement ce qui est coché.
  const chosen = [...sel].filter(([id]) => menuItems.some((i) => i.id === id && menuTypes.some((t) => t.id === i.typeId)));
  const submit = () => a.run(async () => {
    const lines = chosen.map(([itemId, price]) => ({ itemId, price: price ?? 0 }));
    await saveDayMenu(date, lines);
    const n = sellable(date, { id: dayMenuId(date), date, lines } as DayMenu).reduce((s, g) => s + g.items.length, 0);
    setDirty(false); setDone({ date, n });   // message affiché dans la barre et en haut (pas de toast qui le cacherait)
  });
  const isToday = date === ymd();
  const doneMsg = done && `Menu du jour enregistré : ${done.n} plat${done.n > 1 ? 's' : ''} disponible${done.n > 1 ? 's' : ''} dans la Caisse${isToday ? '' : ` le ${frDate(done.date + 'T12:00:00')}`}.`;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Menu du jour</h1>
        <p className="muted">Cochez les menus disponibles. Seuls ceux-ci apparaîtront dans la caisse, au prix indiqué.</p>
      </header>
      <div className="toolbar">
        <TextInput label="Date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <div className="row-wrap" style={{ alignSelf: 'flex-end' }}>
          {saved ? <Badge kind="ok">Enregistré{saved.byName ? ` par ${saved.byName}` : ''}</Badge> : <Badge kind="warn">Pas encore composé</Badge>}
          {editable && prev && <button className="btn btn-ghost btn-sm" onClick={copyPrev}>Reprendre le menu du {frDate(prev.date + 'T12:00:00')}</button>}
        </div>
      </div>
      {doneMsg && (
        <div className="notice notice-ok day-done" role="status" data-testid="daymenu-done">
          <Icon name="check" /><span className="day-done-text">{doneMsg}</span>
          {isToday && can(perm('sales', 'add')) && <a className="btn btn-primary btn-sm" href="#/caisse">Aller à la Caisse</a>}
        </div>
      )}
      {menuTypes.length === 0 && <Notice>Aucun menu enregistré. Ajoutez-les d'abord dans <a href="#/menus">Menus et prix</a>.</Notice>}
      <fieldset className="plain stack" disabled={!editable}>
        {menuTypes.map((t) => {
          const list = menuItems.filter((i) => i.typeId === t.id);
          if (!list.length) return null;
          const n = list.filter((i) => sel.has(i.id)).length;
          return (
            <section key={t.id} className="card">
              <div className="type-head">
                <h2>{t.name} <span className="muted small">{n} / {list.length}</span></h2>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => allOfType(t, n < list.length)}>{n < list.length ? 'Tout cocher' : 'Tout décocher'}</button>
              </div>
              <div className="day-grid">
                {list.map((i) => {
                  const on = sel.has(i.id);
                  return (
                    <div key={i.id} className={`day-item ${on ? 'on' : ''}`}>
                      <div className="day-head">
                        <DishPhoto item={{ ...i, typeName: t.name }} round className="day-dish" />
                        <label className="check"><input type="checkbox" checked={on} onChange={(e) => toggle(i, e.target.checked)} aria-label={i.name} /> {i.name}</label>
                      </div>
                      {on ? <>
                          <MoneyField key={i.id + date} label={`Prix du jour de ${i.name}`} value={sel.get(i.id) ?? null} onChange={(p) => setPrice(i.id, p)} placeholder="Prix" />
                          {i.price > 0 && sel.get(i.id) != null && sel.get(i.id) !== i.price && <span className="muted small" data-testid={`dm-usual-${i.name}`}>Prix habituel : {money(i.price, c.currency)}</span>}
                        </>
                        : <span className="muted small">{i.price > 0 ? `Prix habituel : ${money(i.price, c.currency)}` : 'Prix à définir'}</span>}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </fieldset>
      {editable && menuTypes.length > 0 && (
        <div className={`savebar ${dirty ? 'show' : ''}`}>
          {a.error && <span className="field-error">{a.error}</span>}
          {doneMsg && !dirty && <span className="day-done-bar" role="status"><Icon name="check" /> {doneMsg}</span>}
          <span className={doneMsg && !dirty ? 'sr-only' : 'muted'} data-testid="daymenu-state">{chosen.length} menu(s) choisi(s){a.busy ? ' · enregistrement…' : dirty ? ' · non enregistré' : saved ? ' · aucune modification à enregistrer' : ''}</span>
          {!dirty && done && isToday && can(perm('sales', 'add')) && <a className="btn btn-ghost" href="#/caisse">Aller à la Caisse</a>}
          <button className="btn btn-ghost" disabled={!dirty} onClick={reset}>Annuler</button>
          <button className="btn btn-primary" disabled={!dirty || a.busy} title={!dirty ? 'Aucune modification à enregistrer' : undefined} onClick={submit}><Icon name="check" /> {a.busy ? 'Enregistrement…' : 'Enregistrer le menu du jour'}</button>
        </div>
      )}
    </div>
  );
}
