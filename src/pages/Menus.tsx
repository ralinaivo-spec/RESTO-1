// Paramètres des menus : types et sous-types avec leur prix. Personnalisable sans intervention technique.
import type React from 'react';
import { useState } from 'react';
import { useCan } from '../lib/auth';
import { useTable } from '../lib/db';
import { money, groupDigits, parseNumber } from '../lib/format';
import { addItem, addType, loadSample, move, removeItem, removeType, updateItem, updateType, type MenuItem, type MenuType } from '../lib/menus';
import { perm } from '../lib/permissions';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { DishPhoto } from '../ui/dish';
import { bundledFor, photoFromFile } from '../lib/photos';
import { Badge, Card, Notice, Sheet, TextInput, toast, useAction } from '../ui/kit';

export function MoneyField({ label, value, onChange, ...rest }: { label: string; value: number | null; onChange: (v: number | null) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [txt, setTxt] = useState(value == null ? '' : groupDigits(value).replace(/ /g, ' '));
  return (
    <TextInput label={label} inputMode="numeric" value={txt} {...rest}
      onChange={(e) => { setTxt(e.target.value); const n = parseNumber(e.target.value); onChange(n == null ? null : Math.round(n)); }}
      onBlur={() => { const n = parseNumber(txt); if (n != null) setTxt(groupDigits(Math.round(n)).replace(/ /g, ' ')); }} />
  );
}

export function MenusPage() {
  const can = useCan();
  const c = useCompany();
  const menuTypes = useTable<MenuType>('menuTypes').slice().sort((a, b) => a.order - b.order);
  const menuItems = useTable<MenuItem>('menuItems').slice().sort((a, b) => a.order - b.order);
  const [editItem, setEditItem] = useState<MenuItem | 'new' | null>(null);
  const [newFor, setNewFor] = useState<string>('');
  const [editType, setEditType] = useState<MenuType | 'new' | null>(null);
  const [showOff, setShowOff] = useState(false);
  const a = useAction();
  const editable = can(perm('menus', 'edit'));

  return (
    <div className="page">
      <header className="page-head">
        <h1>Menus et prix</h1>
        <p className="muted">Les types regroupent les menus (ex. Vary sy laoka). Chaque menu a son prix de vente habituel ; le prix peut être changé chaque jour dans le menu du jour.</p>
      </header>
      <div className="row-wrap">
        {can(perm('menus', 'add')) && <button className="btn btn-primary" onClick={() => setEditType('new')}><Icon name="plate" /> Ajouter un type</button>}
        <label className="check"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Afficher les menus désactivés</label>
      </div>
      {a.error && <Notice kind="error">{a.error}</Notice>}
      {menuTypes.length === 0 && (
        <Card title="Aucun menu pour l'instant" icon="plate">
          <p>Ajoutez vos types et menus, ou partez de l'exemple du cahier des charges (Vary sy laoka, Snack, Boissons) que vous pourrez ensuite modifier.</p>
          {can(perm('menus', 'add')) && <div><button className="btn btn-ghost" onClick={() => a.run(async () => { await loadSample(); toast('Exemple chargé'); })}>Charger l'exemple</button></div>}
        </Card>
      )}
      {menuTypes.filter((t) => showOff || t.active).map((t, ti) => {
        const list = menuItems.filter((i) => i.typeId === t.id && (showOff || i.active));
        return (
          <section key={t.id} className="card" data-testid={`type-${t.name}`}>
            <div className="type-head">
              <h2>{t.name} {!t.active && <Badge kind="err">Désactivé</Badge>}</h2>
              {editable && (
                <div className="row-wrap">
                  <button className="icon-btn" aria-label={`Monter ${t.name}`} disabled={ti === 0} onClick={() => a.run(() => move('menuTypes', t.id, -1))}>↑</button>
                  <button className="icon-btn" aria-label={`Descendre ${t.name}`} disabled={ti === menuTypes.length - 1} onClick={() => a.run(() => move('menuTypes', t.id, 1))}>↓</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditType(t)}>Modifier</button>
                </div>
              )}
            </div>
            <div className="list">
              {list.length === 0 && <div className="empty">Aucun menu dans ce type.</div>}
              {list.map((i, k) => (
                <div key={i.id} className={`list-item static ${i.active ? '' : 'off'}`}>
                  <DishPhoto item={i} round className="li-dish" />
                  <span className="li-main"><span className="li-title">{i.name}</span></span>
                  {i.price > 0 ? <span className="price">{money(i.price, c.currency)}</span> : <Badge kind="warn">Prix à définir</Badge>}
                  {!i.active && <Badge kind="err">Désactivé</Badge>}
                  {editable && <>
                    <button className="icon-btn" aria-label={`Monter ${i.name}`} disabled={k === 0} onClick={() => a.run(() => move('menuItems', i.id, -1))}>↑</button>
                    <button className="icon-btn" aria-label={`Descendre ${i.name}`} disabled={k === list.length - 1} onClick={() => a.run(() => move('menuItems', i.id, 1))}>↓</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditItem(i)}>Modifier</button>
                  </>}
                </div>
              ))}
            </div>
            {can(perm('menus', 'add')) && <div><button className="btn btn-ghost btn-sm" onClick={() => { setNewFor(t.id); setEditItem('new'); }}>+ Ajouter un menu dans « {t.name} »</button></div>}
          </section>
        );
      })}
      {editItem && <ItemSheet item={editItem === 'new' ? null : editItem} typeId={editItem === 'new' ? newFor : editItem.typeId} types={menuTypes} onClose={() => setEditItem(null)} />}
      {editType && <TypeSheet type={editType === 'new' ? null : editType} onClose={() => setEditType(null)} />}
    </div>
  );
}

function ItemSheet({ item, typeId, types, onClose }: { item: MenuItem | null; typeId: string; types: MenuType[]; onClose: () => void }) {
  const can = useCan();
  const [name, setName] = useState(item?.name ?? '');
  const [price, setPrice] = useState<number | null>(item?.price ?? null);
  const [type, setType] = useState(typeId);
  const [photo, setPhoto] = useState(item?.photo ?? '');
  const a = useAction();
  const pick = useAction();
  const submit = () => a.run(async () => {
    if (price == null) throw new Error('Indiquez le prix (0 si pas encore connu).');
    const ph = photo !== (item?.photo ?? '') ? { photo } : {};
    if (item) await updateItem(item.id, { name, price, typeId: type, ...ph });
    else { const n = await addItem(type, name, price); if (photo) await updateItem(n.id, { photo }); }
    toast('Menu enregistré'); onClose();
  });
  return (
    <Sheet title={item ? `Modifier « ${item.name} »` : 'Nouveau menu'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <TextInput label="Nom du menu" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex. : Henakisoa" />
        <MoneyField label="Prix de vente (Ar)" value={price} onChange={setPrice} required placeholder="Ex. : 4 000" />
        <div className="field"><label>Photo du plat</label>
          <div className="photo-pick">
            <DishPhoto item={{ name: name || 'plat', photo, typeId: type }} round />
            <div className="stack-sm">
              <label className="btn btn-ghost btn-sm">
                <Icon name="upload" /> {photo ? 'Changer la photo' : 'Prendre ou choisir une photo'}
                <input type="file" accept="image/*" hidden data-testid="dish-photo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick.run(async () => setPhoto(await photoFromFile(f))); }} />
              </label>
              {photo && <button type="button" className="link small" onClick={() => setPhoto('')}>Retirer la photo</button>}
            </div>
          </div>
          <div className="field-hint">{photo ? 'Photo réduite automatiquement (légère), partagée avec les autres appareils.' : bundledFor(name, types.find((t) => t.id === type)?.name) ? 'Sans photo à vous, une photo d’illustration fournie avec l’application est utilisée (selon le nom du plat ou son type).' : 'Sans photo, une illustration est affichée.'}</div>
          {pick.error && <div className="field-error">{pick.error}</div>}
        </div>
        <div className="field"><label htmlFor="type-sel">Type</label>
          <select id="type-sel" className="input" value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </div>
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end">
          {item && can(perm('menus', 'edit')) && (item.active
            ? <button type="button" className="btn btn-ghost" onClick={() => a.run(async () => { await updateItem(item.id, { active: false }); toast('Menu désactivé'); onClose(); })}>Désactiver</button>
            : <button type="button" className="btn btn-ghost" onClick={() => a.run(async () => { await updateItem(item.id, { active: true }); toast('Menu réactivé'); onClose(); })}>Réactiver</button>)}
          {item && can(perm('menus', 'delete')) && <button type="button" className="btn btn-ghost danger" onClick={() => a.run(async () => { await removeItem(item.id); toast('Menu supprimé'); onClose(); })}><Icon name="trash" /> Supprimer</button>}
          <button className="btn btn-primary" disabled={a.busy}>Enregistrer</button>
        </div>
      </form>
    </Sheet>
  );
}

function TypeSheet({ type, onClose }: { type: MenuType | null; onClose: () => void }) {
  const can = useCan();
  const [name, setName] = useState(type?.name ?? '');
  const a = useAction();
  return (
    <Sheet title={type ? `Modifier « ${type.name} »` : 'Nouveau type de menu'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { if (type) await updateType(type.id, { name }); else await addType(name); toast('Type enregistré'); onClose(); }); }}>
        <TextInput label="Nom du type" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex. : Vary sy laoka, Snack, Boissons" />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end">
          {type && can(perm('menus', 'edit')) && (type.active
            ? <button type="button" className="btn btn-ghost" onClick={() => a.run(async () => { await updateType(type.id, { active: false }); toast('Type désactivé'); onClose(); })}>Désactiver</button>
            : <button type="button" className="btn btn-ghost" onClick={() => a.run(async () => { await updateType(type.id, { active: true }); toast('Type réactivé'); onClose(); })}>Réactiver</button>)}
          {type && can(perm('menus', 'delete')) && <button type="button" className="btn btn-ghost danger" onClick={() => a.run(async () => { await removeType(type.id); toast('Type supprimé'); onClose(); })}><Icon name="trash" /> Supprimer</button>}
          <button className="btn btn-primary" disabled={a.busy}>Enregistrer</button>
        </div>
      </form>
    </Sheet>
  );
}
