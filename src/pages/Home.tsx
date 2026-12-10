// Accueil : tableau de bord adapté au rôle (vendeuse : ses ventes ; gérante et responsables : chiffres, graphiques, alertes).
import { useEffect, useState } from 'react';
import { roleOf, useCurrentUser } from '../lib/auth';
import { Dashboard } from './Dashboard';
import { outboxCount } from '../lib/db';
import { SUPERADMIN_ROLE, ADMIN_ROLE } from '../lib/permissions';
import { useCompany } from '../lib/settings';
import { isStandalone, persistStorage, storageInfo } from '../lib/install';
import { Icon } from '../ui/icons';
import { Card, Notice, useOnline } from '../ui/kit';
import { useTable } from '../lib/db';
import { type MenuItem, type MenuType } from '../lib/menus';
import { bundledUrl, photoOf } from '../lib/photos';
import { PHOTO_CREDITS } from '../lib/photoCredits';
import { DishPhoto } from '../ui/dish';
import { CloudBanner } from './Cloud';

/** Bandeau des plats de la carte (avec leur photo ; à défaut, les plats malgaches fournis). */
function HomeDishes() {
  const items = useTable<MenuItem>('menuItems');
  const types = useTable<MenuType>('menuTypes');
  const tOrder = new Map(types.map((t) => [t.id, t.active ? t.order : 1e6]));
  const seen = new Set<string>();
  let list: { key: string; name: string; photo?: string }[] = items
    .filter((i) => i.active && !/^autres?$/i.test(i.name.trim()) && (tOrder.get(i.typeId) ?? 1e6) < 1e6)
    .sort((a, b) => (tOrder.get(a.typeId)! - tOrder.get(b.typeId)!) || a.order - b.order)
    .map((i) => ({ key: i.id, name: i.name, photo: photoOf(i) }))
    .filter((x) => x.photo && !seen.has(x.photo) && !!seen.add(x.photo));
  if (list.length < 3) list = PHOTO_CREDITS.map((p) => ({ key: p.slug, name: p.dish, photo: bundledUrl(p.slug) }));
  return (
    <div className="home-dishes" data-testid="home-dishes" aria-label="Nos plats">
      {list.slice(0, 12).map((x) => <figure key={x.key}><DishPhoto item={x} round /><figcaption>{x.name}</figcaption></figure>)}
    </div>
  );
}

const PHASES = [
  ['Analyse et architecture', true], ['Interface et paramètres généraux', true], ['Utilisateurs et permissions', true],
  ['Menus et menu du jour', true], ['Ventes et tickets de caisse', true], ['Achats et dépenses', true],
  ['Caisse et versements hebdomadaires', true], ['Rapports et tableaux de bord', true], ['Synchronisation en ligne', true],
  ['Sauvegarde, restauration et sécurité', true], ['Tests complets et mise en service', true],
] as const;

export function DeviceCard() {
  const online = useOnline();
  const [info, setInfo] = useState<{ persisted: boolean; usage: number } | null>(null);
  const [pending, setPending] = useState(0);
  useEffect(() => { storageInfo().then(setInfo); outboxCount().then(setPending); }, []);
  const protect = async () => { await persistStorage(); setInfo(await storageInfo()); };
  return (
    <Card title="Cet appareil" icon="phone">
      <ul className="status-list">
        <li><span className={`dot ${online ? 'ok' : 'warn'}`} /><span>{online ? 'Connecté à Internet' : 'Hors connexion : tout continue de fonctionner'}</span></li>
        <li><span className="dot ok" /><span>Données enregistrées sur l'appareil{info ? ` (${(info.usage / 1048576).toFixed(1).replace('.', ',')} Mo)` : ''}</span></li>
        <li><span className={`dot ${info?.persisted ? 'ok' : 'warn'}`} /><span>{info?.persisted ? 'Stockage protégé : le navigateur ne les effacera pas' : 'Stockage pas encore protégé'}
          {info && !info.persisted && <> · <button className="link inline" onClick={protect}>Protéger</button></>}</span></li>
        <li><span className={`dot ${isStandalone() ? 'ok' : 'warn'}`} /><span>{isStandalone() ? 'Application installée' : <>Pas encore installée · <a href="#/compte">Installer</a></>}</span></li>
        <li><span className="dot muted" /><span>Partage avec les autres appareils : à la phase 9 ({pending} modification{pending > 1 ? 's' : ''} en attente d'envoi)</span></li>
      </ul>
    </Card>
  );
}

export function HomePage() {
  const u = useCurrentUser()!;
  const c = useCompany();
  const role = roleOf(u);
  const admin = u.roleId === SUPERADMIN_ROLE || u.roleId === ADMIN_ROLE;
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="page">
      <header className="page-head">
        <div className="muted cap">{today}</div>
        <h1>Bonjour {u.fullName.split(' ')[0]}</h1>
        <div className="muted">{role?.name ?? 'Rôle inconnu'} · {c.name}</div>
      </header>
      <CloudBanner />
      <HomeDishes />
      <Dashboard />
      <div className="grid2">
        <DeviceCard />
        {admin ? (
          <Card title="Avancement de RESTO-1" icon="info">
            <ol className="phases">
              {PHASES.map(([label, done], i) => <li key={label} className={done ? 'done' : ''}>{done ? <Icon name="check" size={16} /> : <span className="num">{i + 1}</span>} {label}</li>)}
            </ol>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
