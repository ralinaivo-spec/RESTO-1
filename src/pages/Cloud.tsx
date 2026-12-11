// Synchronisation en ligne : relier l'appareil au cloud du restaurant, état, envoi en attente, historique.
import { useState } from 'react';
import { audit, useCan } from '../lib/auth';
import { get, save, useMeta, useTable, type BaseRecord, type TableName } from '../lib/db';
import { CLOUD_EMAIL, CLOUD_KEY, CLOUD_URL } from '../lib/cloudDefaults';
import { frDateTime } from '../lib/format';
import { perm } from '../lib/permissions';
import { connectCloud, disconnectCloud, repairSync, syncNow, useSyncStatus, type DeviceRec, type SyncLogLine } from '../lib/sync';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, PasswordInput, Sheet, TextInput, toast, useAction } from '../ui/kit';

/** Formulaire « Relier cet appareil » : e-mail et mot de passe du compte cloud du restaurant. */
export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export function CloudJoinForm({ onDone, submitLabel = 'Relier cet appareil' }: { onDone?: () => void; submitLabel?: string }) {
  const [email, setEmail] = useState(CLOUD_EMAIL);
  const [pwd, setPwd] = useState('');
  const [touched, setTouched] = useState(false);
  const [adv, setAdv] = useState(false);
  const [url, setUrl] = useState(CLOUD_URL);
  const [key, setKey] = useState(CLOUD_KEY);
  const a = useAction();
  const emailError = touched && email && !isEmail(email) ? 'Adresse e-mail invalide : elle doit ressembler à nom@exemple.com (ce n’est pas le nom d’utilisateur de la caisse).' : null;
  // Champs à part (noms distincts, saisie automatique coupée) : le navigateur ne doit pas y mettre l'identifiant
  // ni le mot de passe de connexion à RESTO-1, qui sont différents du compte cloud.
  return (
    <form className="stack" autoComplete="off" data-testid="cloud-join" onSubmit={(e) => { e.preventDefault(); setTouched(true); a.run(async () => {
      if (!isEmail(email)) throw new Error('Adresse e-mail invalide : saisissez l’e-mail du compte cloud du restaurant (ex. : nom@gmail.com).');
      await connectCloud(url, key, email.trim(), pwd); toast('Appareil relié : les données arrivent…'); onDone?.();
    }); }}>
      <TextInput label="E-mail du compte cloud du restaurant" type="email" name="cloud-email" inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => setTouched(true)} required error={emailError} />
      <PasswordInput label="Mot de passe du compte cloud" name="cloud-password" value={pwd} onChange={(e) => setPwd(e.target.value)} required autoComplete="new-password" data-lpignore="true" data-1p-ignore="true"
        hint="Le mot de passe du compte cloud, pas celui de votre connexion à la caisse." />
      {adv ? <>
        <TextInput label="Adresse du projet" name="cloud-url" value={url} onChange={(e) => setUrl(e.target.value)} autoCapitalize="none" autoComplete="off" />
        <TextInput label="Clé publique" name="cloud-key" value={key} onChange={(e) => setKey(e.target.value)} autoCapitalize="none" autoComplete="off" />
      </> : <button type="button" className="link small" onClick={() => setAdv(true)}>Réglages avancés (autre projet)</button>}
      {a.error && <Notice kind="error">{a.error}</Notice>}
      <div><button className="btn btn-primary" disabled={a.busy || !email || !pwd}><Icon name="cloud" /> {a.busy ? 'Connexion…' : submitLabel}</button></div>
    </form>
  );
}

const LABELS: Record<string, [string, 'ok' | 'warn' | 'err' | 'muted']> = {
  ok: ['Synchronisé', 'ok'], syncing: ['Synchronisation…', 'warn'], offline: ['Hors connexion', 'warn'], error: ['Erreur', 'err'], off: ['Non relié', 'muted'],
};

export function CloudTab() {
  const can = useCan();
  const st = useSyncStatus();
  const cloud = useMeta<{ url: string; email: string } | null>('cloud', null);
  const log = useMeta<SyncLogLine[]>('syncLog', []);
  const [off, setOff] = useState(false);
  const [label, kind] = LABELS[st.state];
  const manage = can(perm('sync', 'edit')) || can(perm('company', 'edit'));
  return (
    <div className="stack">
      <Card title="Synchronisation en ligne" icon="cloud" actions={<Badge kind={kind}>{label}</Badge>}>
        {cloud ? (
          <div className="stack" data-testid="cloud-on">
            <p className="small">Relié avec le compte <strong>{cloud.email}</strong>. {st.lastSync ? `Dernière synchronisation : ${frDateTime(st.lastSync)}.` : ''}</p>
            <p className="small">{st.pending ? `${st.pending} modification(s) en attente d’envoi : elles partiront dès que la connexion reviendra.` : 'Toutes les modifications de cet appareil sont envoyées.'}</p>
            {st.state === 'error' && st.error && <Notice kind="error">{st.error}</Notice>}
            <div className="row-wrap">
              <button className="btn btn-primary" onClick={() => syncNow()}><Icon name="cloud" /> Synchroniser maintenant</button>
              {manage && <button className="btn btn-ghost" onClick={() => setOff(true)}>Délier cet appareil</button>}
            </div>
          </div>
        ) : manage ? (
          <div className="stack">
            <p className="small muted">Sans cloud, les données restent seulement sur cet appareil. Reliez-le pour partager ventes, dépenses et caisse entre la tablette, l’ordinateur et les téléphones, et pour les mettre à l’abri.</p>
            <CloudJoinForm onDone={() => audit('sync.connect', 'Appareil relié au cloud', 'medium')} />
          </div>
        ) : <Notice>Cet appareil n’est pas relié au cloud. Demandez à un responsable de le relier.</Notice>}
      </Card>
      {cloud && <ConflictsCard />}
      {cloud && <DevicesCard />}
      {cloud && manage && <RepairCard />}
      <Card title="Travailler sans Internet" icon="info">
        <p className="small">Tout est d’abord enregistré sur l’appareil : vous pouvez vendre et saisir sans connexion. Les modifications attendent dans une file d’envoi et partent toutes seules au retour d’Internet. Les modifications des différents appareils sont fusionnées information par information, sans doublon.</p>
      </Card>
      {cloud && log.length > 0 && (
        <Card title="Dernières synchronisations">
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Quand</th><th className="r">Envoyées</th><th className="r">Reçues</th><th>Remarque</th></tr></thead>
            <tbody>{log.slice(0, 10).map((l, i) => <tr key={i}><td>{frDateTime(l.at)}</td><td className="r num">{l.sent}</td><td className="r num">{l.received}</td><td>{l.error ?? (l.conflicts ? `${l.conflicts} conflit(s) résolu(s)` : '')}</td></tr>)}</tbody>
          </table></div>
        </Card>
      )}
      {off && (
        <Sheet title="Délier cet appareil" onClose={() => setOff(false)}>
          <p>Cet appareil ne se synchronisera plus. Ses données restent sur l’appareil.{st.pending ? ` Attention : ${st.pending} modification(s) ne sont pas encore envoyées.` : ''}</p>
          <div className="row-end">
            <button className="btn btn-ghost" onClick={() => setOff(false)}>Annuler</button>
            <button className="btn btn-primary danger-fill" onClick={async () => { await audit('sync.disconnect', 'Appareil délié du cloud', 'medium'); await syncNow(); await disconnectCloud(); toast('Appareil délié'); setOff(false); }}>Délier</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** Bandeau d'accueil « Relier cet appareil au cloud », tant que l'appareil n'est pas relié. */
export function CloudBanner() {
  const can = useCan();
  const cloud = useMeta<{ url: string; email: string } | null>('cloud', null);
  const [open, setOpen] = useState(false);
  if (cloud) return null;
  const manage = can(perm('sync', 'edit')) || can(perm('company', 'edit'));
  return (
    <div className="cloud-banner" data-testid="cloud-banner">
      <Icon name="cloud" size={28} />
      <div className="cb-text"><b>Relier cet appareil au cloud</b>
        <span className="small">{manage ? 'Pour partager ventes, dépenses et caisse avec les autres appareils et les mettre à l’abri.' : 'Cet appareil n’est pas encore relié : demandez à un responsable de le relier.'}</span></div>
      {manage && <button className="btn btn-primary" onClick={() => setOpen(true)}><Icon name="cloud" /> Relier cet appareil</button>}
      {open && <Sheet title="Relier cet appareil au cloud" onClose={() => setOpen(false)}>
        <p className="small muted">Saisissez le compte cloud du restaurant (le même sur tous les appareils). Le mot de passe n’est jamais affiché ni enregistré en clair.</p>
        <CloudJoinForm onDone={() => { audit('sync.connect', 'Appareil relié au cloud', 'medium'); setOpen(false); }} />
      </Sheet>}
    </div>
  );
}

// ---------- Repris de TSENA-1 : conflits avec « Rétablir », appareils reliés, réparation ----------
const TBL: Record<string, string> = {
  sales: 'Vente', expenses: 'Dépense', payouts: 'Versement', closings: 'Journée de caisse', menuItems: 'Menu', menuTypes: 'Type de menu', dayMenus: 'Menu du jour',
  expenseCategories: 'Catégorie', users: 'Utilisateur', roles: 'Rôle', settings: 'Paramètres',
};
const FLD: Record<string, string> = {
  name: 'nom', price: 'prix', active: 'actif', order: 'ordre', typeId: 'type', photo: 'photo', lines: 'plats', total: 'total', amount: 'montant', note: 'note',
  description: 'description', qty: 'quantité', unitPrice: 'prix unitaire', categoryId: 'catégorie', fullName: 'nom', roleId: 'rôle', email: 'e-mail', status: 'état',
  counted: 'montant compté', gap: 'écart', receivedBy: 'reçu par', permissions: 'droits', deleted: 'suppression',
};
const show = (v: any): string => {
  if (v == null || v === '') return '(vide)';
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  if (typeof v === 'number') return v.toLocaleString('fr-FR');
  if (Array.isArray(v)) return `${v.length} élément(s)`;
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 80);
  return String(v).slice(0, 120);
};
const recLabel = (tbl: string, id: string) => {
  const r = get<any>(tbl as TableName, id);
  return r ? (r.number || r.name || r.fullName || r.description || r.date || id.slice(0, 8)) : `${id.slice(0, 8)} (supprimé)`;
};
const devName = (id?: string) => (id ? get<DeviceRec>('devices', id)?.name || 'autre appareil' : '');

interface ConflictRec extends BaseRecord { tbl: string; recId: string; field: string; kept: any; lost: any; keptBy?: string; lostBy?: string; keptDev?: string; lostDev?: string; keptAt: string; lostAt: string; resolved?: boolean; resolution?: string }

function ConflictsCard() {
  const can = useCan();
  const rows = useTable<ConflictRec>('syncConflicts');
  const [showAll, setShowAll] = useState(false);
  const open = rows.filter((c) => !c.resolved).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const done = rows.filter((c) => c.resolved).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 20);
  const list = showAll ? [...open, ...done] : open;
  const admin = can(perm('sync', 'edit')) || can(perm('company', 'edit'));
  const close = (c: ConflictRec, resolution: string) => save('syncConflicts', { id: c.id, resolved: true, resolution });
  return (
    <Card title="Conflits de synchronisation" icon="alert" actions={done.length > 0 ? <button className="btn btn-ghost btn-sm" onClick={() => setShowAll(!showAll)}>{showAll ? 'Masquer les conflits réglés' : 'Voir aussi les conflits réglés'}</button> : undefined}>
      <p className="small muted">Quand la même information est modifiée sur deux appareils avant la synchronisation, la modification la plus récente est gardée partout. L’autre valeur n’est pas perdue : elle est notée ici et peut être rétablie.</p>
      {list.length === 0 ? <Notice kind="ok">Aucun conflit à vérifier : toutes les modifications ont été fusionnées.</Notice> : (
        <div className="list" data-testid="conflicts">
          {list.map((c) => {
            const scalar = c.lost == null || typeof c.lost !== 'object';
            return (
              <div key={c.id} className="list-item static" style={{ alignItems: 'flex-start', opacity: c.resolved ? 0.6 : 1 }}>
                <div className="li-main">
                  <div className="li-title">{TBL[c.tbl] ?? c.tbl} {recLabel(c.tbl, c.recId)} — {FLD[c.field] ?? c.field}</div>
                  <div className="small">Gardé : <b>{show(c.kept)}</b> <span className="muted">({c.keptBy || '?'}{c.keptDev ? `, ${devName(c.keptDev)}` : ''}, {frDateTime(c.keptAt)})</span></div>
                  <div className="small">Écarté : <b>{show(c.lost)}</b> <span className="muted">({c.lostBy || '?'}{c.lostDev ? `, ${devName(c.lostDev)}` : ''}, {frDateTime(c.lostAt)})</span></div>
                  {c.resolved && <div className="small muted">Réglé : {c.resolution}</div>}
                </div>
                {!c.resolved && admin && (
                  <div className="row-wrap">
                    {scalar && get(c.tbl as TableName, c.recId) && <button className="btn btn-ghost btn-sm" onClick={async () => {
                      await save(c.tbl as TableName, { id: c.recId, [c.field]: c.lost });
                      await close(c, `valeur écartée rétablie (${show(c.lost)})`);
                      await audit('sync.restore', `${TBL[c.tbl] ?? c.tbl} ${recLabel(c.tbl, c.recId)} : ${FLD[c.field] ?? c.field} rétabli à « ${show(c.lost)} »`, 'medium');
                      toast('Valeur rétablie');
                    }}>Rétablir l’autre valeur</button>}
                    <button className="btn btn-ghost btn-sm" onClick={() => close(c, 'valeur gardée confirmée')}>C’est bon</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function DevicesCard() {
  const devices = useTable<DeviceRec>('devices');
  const me = useMeta<string>('deviceId', '');
  const list = [...devices].sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''));
  return (
    <Card title="Appareils reliés" icon="phone">
      <p className="small muted">Les appareils qui se sont synchronisés avec le cloud du restaurant. Le nom de cet appareil se change dans « Mon compte ».</p>
      {list.length === 0 ? <p className="small muted">Cet appareil apparaîtra ici après sa première synchronisation.</p> : (
        <div className="list" data-testid="devices">
          {list.map((d) => (
            <div key={d.id} className="list-item static">
              <div className="li-main"><div className="li-title">{d.name || 'Appareil sans nom'}{d.id === me ? ' — cet appareil' : ''}</div>
                <div className="li-sub">{d.lastSeen ? `vu le ${frDateTime(d.lastSeen)}` : ''}{d.version ? ` · version ${d.version}` : ''}</div></div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function RepairCard() {
  const a = useAction();
  return (
    <Card title="Réparer la synchronisation" icon="refresh">
      <p className="small muted">Renvoie toutes les fiches de cet appareil et retélécharge tout le cloud. À utiliser si un appareil semble ne pas avoir les mêmes données que les autres. Rien n’est effacé : tout est fusionné comme d’habitude.</p>
      <div><button className="btn btn-ghost" disabled={a.busy} onClick={() => a.run(async () => { await repairSync(); await audit('sync.repair', 'Resynchronisation complète de l’appareil', 'low'); toast('Synchronisation réparée : tout est à jour'); })}><Icon name="refresh" /> {a.busy ? 'Réparation en cours…' : 'Tout resynchroniser'}</button></div>
      {a.error && <Notice kind="error">{a.error}</Notice>}
    </Card>
  );
}
