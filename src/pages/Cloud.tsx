// Synchronisation en ligne : relier l'appareil au cloud du restaurant, état, envoi en attente, historique.
import { useState } from 'react';
import { audit, useCan } from '../lib/auth';
import { useMeta } from '../lib/db';
import { CLOUD_EMAIL, CLOUD_KEY, CLOUD_URL } from '../lib/cloudDefaults';
import { frDateTime } from '../lib/format';
import { perm } from '../lib/permissions';
import { connectCloud, disconnectCloud, syncNow, useSyncStatus, type SyncLogLine } from '../lib/sync';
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
