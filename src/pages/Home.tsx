// Accueil : adapté au rôle. Les modules (ventes, dépenses, caisse…) s'ajouteront ici au fil des phases.
import { useEffect, useState } from 'react';
import { roleOf, useCurrentUser } from '../lib/auth';
import { outboxCount } from '../lib/db';
import { SUPERADMIN_ROLE, ADMIN_ROLE } from '../lib/permissions';
import { useCompany } from '../lib/settings';
import { isStandalone, persistStorage, storageInfo } from '../lib/install';
import { Icon } from '../ui/icons';
import { Card, Notice, useOnline } from '../ui/kit';

const PHASES = [
  ['Analyse et architecture', true], ['Interface et paramètres généraux', true], ['Utilisateurs et permissions', false],
  ['Menus et menu du jour', false], ['Ventes et tickets de caisse', false], ['Achats et dépenses', false],
  ['Caisse et versements hebdomadaires', false], ['Rapports et tableaux de bord', false], ['Synchronisation en ligne', false],
  ['Sauvegarde, restauration et sécurité', false], ['Tests complets et mise en service', false],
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
      <div className="grid2">
        <DeviceCard />
        {admin ? (
          <Card title="Avancement de RESTO-1" icon="info">
            <ol className="phases">
              {PHASES.map(([label, done], i) => <li key={label} className={done ? 'done' : ''}>{done ? <Icon name="check" size={16} /> : <span className="num">{i + 1}</span>} {label}</li>)}
            </ol>
          </Card>
        ) : (
          <Card title="Bienvenue" icon="plate">
            <Notice>L'interface de vente arrive à la phase 5. Pour l'instant, vous pouvez changer votre mot de passe dans « Mon compte ».</Notice>
          </Card>
        )}
      </div>
    </div>
  );
}
