// Menu du jour : la gérante coche les menus disponibles aujourd'hui et ajuste leur prix si besoin.
// Seuls ces menus apparaissent dans la caisse.
import { useEffect, useMemo, useState } from 'react';
import { useCan } from '../lib/auth';
import { useTable } from '../lib/db';
import { frDate, money, ymd } from '../lib/format';
import { dayMenuId, previousDayMenu, saveDayMenu, type DayMenu, type MenuItem, type MenuType } from '../lib/menus';
import { perm } from '../lib/permissions';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Notice, TextInput, toast, useAction } from '../ui/kit';
import { MoneyField } from './Menus';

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
  const a = useAction();

  const reset = () => { setSel(new Map((saved?.lines ?? []).map((l) => [l.itemId, l.price]))); setDirty(false); };
  useEffect(reset, [date, saved?.updatedAt]);
  const prev = useMemo(() => previousDayMenu(date, dayMenus), [date, dayMenus]);

  const toggle = (it: MenuItem, on: boolean) => { const m = new Map(sel); if (on) m.set(it.id, it.price || null); else m.delete(it.id); setSel(m); setDirty(true); };
  const setPrice = (id: string, p: number | null) => { const m = new Map(sel); m.set(id, p); setSel(m); setDirty(true); };
  const copyPrev = () => { if (!prev) return; setSel(new Map(prev.lines.filter((l) => menuItems.some((i) => i.id === l.itemId)).map((l) => [l.itemId, l.price]))); setDirty(true); };
  const allOfType = (t: MenuType, on: boolean) => { const m = new Map(sel); menuItems.filter((i) => i.typeId === t.id).forEach((i) => (on ? m.set(i.id, m.get(i.id) ?? (i.price || null)) : m.delete(i.id))); setSel(m); setDirty(true); };

  const submit = () => a.run(async () => {
    await saveDayMenu(date, [...sel].map(([itemId, price]) => ({ itemId, price: price ?? 0 })));
    setDirty(false); toast('Menu du jour enregistré');
  });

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
                      <label className="check"><input type="checkbox" checked={on} onChange={(e) => toggle(i, e.target.checked)} aria-label={i.name} /> {i.name}</label>
                      {on ? <MoneyField key={i.id + date} label={`Prix du jour de ${i.name}`} value={sel.get(i.id) ?? null} onChange={(p) => setPrice(i.id, p)} placeholder="Prix" />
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
          <span className="muted">{sel.size} menu(s) choisi(s){dirty ? ' · non enregistré' : ''}</span>
          <button className="btn btn-ghost" disabled={!dirty} onClick={reset}>Annuler</button>
          <button className="btn btn-primary" disabled={!dirty || a.busy} onClick={submit}><Icon name="check" /> Enregistrer le menu du jour</button>
        </div>
      )}
    </div>
  );
}
