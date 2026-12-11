// Sauvegardes : état, téléchargement, copies sur l'appareil et dans le cloud, restauration, transfert, remises à zéro.
import { useEffect, useState } from 'react';
import { useCan } from '../lib/auth';
import { useMeta, useTable } from '../lib/db';
import { frDateTime } from '../lib/format';
import { perm } from '../lib/permissions';
import {
  BackupLockedError, restorePlan, type RestoreMode,
  cloudCopy, countsOf, countsText, downloadBackup, localCopyData, refreshCopies, fetchCloudCopy, listCloudCopies, localCopies, PHRASES, phraseOk, readBackup,
  resetAll, resetOperations, restoreData, type CloudCopyInfo, type Data,
} from '../lib/backup';
import { useSyncStatus } from '../lib/sync';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, PasswordInput, Sheet, TextInput, Toggle, toast, useAction } from '../ui/kit';

const daysSince = (iso?: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

/** Fenêtre de confirmation forte : mot de passe + phrase tapée + case cochée. */
function StrongConfirm({ title, phrase, danger, children, button, onConfirm, onClose }: {
  title: string; phrase: string; danger?: boolean; children: React.ReactNode; button: string;
  onConfirm: (password: string, typed: string) => Promise<void>; onClose: () => void;
}) {
  const [pwd, setPwd] = useState('');
  const [typed, setTyped] = useState('');
  const [ack, setAck] = useState(false);
  const a = useAction();
  const ready = pwd && phraseOk(typed, phrase) && ack;
  return (
    <Sheet title={title} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ready) a.run(() => onConfirm(pwd, typed)); }}>
        {children}
        <Notice kind="info">Juste avant, RESTO-1 fait automatiquement une sauvegarde : un fichier est téléchargé, une copie est gardée sur l’appareil{' '}et, si l’appareil est relié, une copie est envoyée dans le cloud.</Notice>
        <TextInput label={`Tapez « ${phrase} » pour confirmer`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" />
        <PasswordInput label="Votre mot de passe" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="current-password" />
        <label className="check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> J’ai compris ce qui va se passer</label>
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className={'btn btn-primary' + (danger ? ' danger-fill' : '')} disabled={!ready || a.busy}>{a.busy ? 'En cours…' : button}</button>
        </div>
      </form>
    </Sheet>
  );
}

export function BackupPage({ embedded = false }: { embedded?: boolean } = {}) {
  const can = useCan();
  useTable('sales'); useTable('expenses'); useTable('payouts'); useTable('users');
  const lastFile = useMeta<string | null>('lastFileBackup', null);
  const lastCloud = useMeta<string | null>('lastCloudCopy', null);
  useMeta('copiesVersion', 0);
  const cloud = useMeta<{ email: string } | null>('cloud', null);
  const st = useSyncStatus();
  const counts = countsOf();
  const local = localCopies();
  const [restore, setRestore] = useState<{ label: string; data: Data; counts: ReturnType<typeof countsOf>; createdAt?: string } | null>(null);
  const [locked, setLocked] = useState<File | null>(null);
  const [lockPwd, setLockPwd] = useState(''); const [lockPwd2, setLockPwd2] = useState(''); const [lockOn, setLockOn] = useState(false);
  const [cloudList, setCloudList] = useState<CloudCopyInfo[] | null>(null);
  const fileA = useAction(), cloudA = useAction(), dl = useAction();
  const canRestore = can(perm('backup', 'validate'));
  const canAdd = can(perm('backup', 'add'));
  const canReset = can('system.reset');
  const fileAge = daysSince(lastFile);

  const loadCloud = () => cloudA.run(async () => setCloudList(await listCloudCopies()));
  useEffect(() => { if (cloud && navigator.onLine) loadCloud(); }, [cloud?.email]);
  const [, setTick] = useState(0);
  useEffect(() => { refreshCopies().then(() => setTick((x) => x + 1)); }, []);

  return (
    <div className={embedded ? 'stack' : 'page stack'}>
      {!embedded && <header className="page-head"><h1>Sauvegardes</h1></header>}
      <p className="muted">Vos données sont protégées de plusieurs façons. Gardez aussi régulièrement un fichier de sauvegarde hors de l’appareil (clé USB, Google Drive, e-mail).</p>

      <Card title="État de la protection" icon="shield">
        <ul className="plain stack-sm" data-testid="backup-status">
          <li><Icon name="check" size={16} /> <b>Enregistrement immédiat</b> : chaque vente ou saisie est écrite sur l’appareil dès sa validation, même sans Internet.</li>
          <li>{cloud ? <Icon name="check" size={16} /> : <Icon name="alert" size={16} />} <b>Sauvegarde continue dans le cloud</b> : {cloud ? (st.pending ? `${st.pending} modification(s) en attente d’envoi` : 'tout est envoyé') : 'appareil non relié (Paramètres → Synchronisation)'}.</li>
          <li><Icon name={local.length ? 'check' : 'alert'} size={16} /> <b>Copie complète du jour sur l’appareil</b> : {local[0] ? `dernière le ${frDateTime(local[0].at)}` : 'pas encore faite'}.</li>
          <li><Icon name={lastCloud ? 'check' : 'alert'} size={16} /> <b>Copie complète quotidienne dans le cloud</b> : {lastCloud ? `dernière le ${frDateTime(lastCloud)}` : 'pas encore faite'}.</li>
          <li><Icon name={fileAge != null && fileAge < 7 ? 'check' : 'alert'} size={16} /> <b>Fichier de sauvegarde</b> : {lastFile ? `dernier téléchargé le ${frDateTime(lastFile)}` : 'jamais téléchargé sur cet appareil'}.</li>
        </ul>
        {(fileAge == null || fileAge >= 7) && <Notice kind="warn">Téléchargez un fichier de sauvegarde au moins une fois par semaine et rangez-le hors de cet appareil.</Notice>}
      </Card>

      {can(perm('backup', 'export')) && (
        <Card title="Télécharger une sauvegarde" icon="download">
          <p className="small">Un seul fichier avec toutes les données : {countsText(counts)}. Il sert à restaurer ou à installer RESTO-1 sur un nouvel appareil.</p>
          {dl.error && <Notice kind="error">{dl.error}</Notice>}
          <Toggle checked={lockOn} onChange={setLockOn} label="Protéger le fichier par un mot de passe (facultatif)" hint="Conseillé si le fichier part sur une clé USB, par e-mail ou dans Google Drive. Sans ce mot de passe, le fichier ne peut pas être relu : notez-le." />
          {lockOn && <div className="grid2" data-testid="lock-fields">
            <PasswordInput label="Mot de passe du fichier" value={lockPwd} onChange={(e) => setLockPwd(e.target.value)} autoComplete="new-password" />
            <PasswordInput label="Le même, une deuxième fois" value={lockPwd2} onChange={(e) => setLockPwd2(e.target.value)} autoComplete="new-password" />
          </div>}
          <div><button className="btn btn-primary" disabled={dl.busy} onClick={() => dl.run(async () => {
            if (lockOn && lockPwd !== lockPwd2) throw new Error('Les deux mots de passe du fichier ne sont pas identiques.');
            await downloadBackup('manuelle', lockOn ? lockPwd : undefined); toast(lockOn ? 'Fichier de sauvegarde protégé téléchargé' : 'Fichier de sauvegarde téléchargé'); setLockPwd(''); setLockPwd2('');
          })}><Icon name="download" /> Télécharger la sauvegarde</button></div>
        </Card>
      )}

      {canRestore && (
        <Card title="Restaurer depuis un fichier" icon="upload">
          <p className="small">Choisissez un fichier de sauvegarde RESTO-1. Vous verrez son contenu avant de confirmer.</p>
          <label className="btn btn-ghost">
            <Icon name="upload" /> Choisir un fichier de sauvegarde
            <input type="file" accept=".json,application/json" hidden data-testid="restore-file" onChange={(e) => {
              const f = e.target.files?.[0]; e.target.value = '';
              if (f) fileA.run(async () => {
                try { const b = await readBackup(f); setRestore({ label: `fichier du ${frDateTime(b.createdAt)}`, data: b.payload, counts: countsOf(b.payload), createdAt: b.createdAt }); }
                catch (er) { if (er instanceof BackupLockedError) setLocked(f); else throw er; }
              });
            }} />
          </label>
          {fileA.error && <Notice kind="error">{fileA.error}</Notice>}
          {locked && <UnlockSheet file={locked} onClose={() => setLocked(null)} onOpen={(b) => { setLocked(null); setRestore({ label: `fichier protégé du ${frDateTime(b.createdAt)}`, data: b.payload, counts: countsOf(b.payload), createdAt: b.createdAt }); }} />}
        </Card>
      )}

      <Card title="Copies sur cet appareil" icon="phone">
        <p className="small muted">Une copie complète chaque jour (7 derniers jours) et avant chaque restauration ou remise à zéro.</p>
        {local.length ? (
          <div className="table-wrap"><table className="t" data-testid="local-copies">
            <thead><tr><th>Quand</th><th>Raison</th><th className="r">Ventes</th><th className="r">Fiches</th>{canRestore && <th />}</tr></thead>
            <tbody>{local.map((c) => (
              <tr key={c.id}><td>{frDateTime(c.at)}</td><td>{c.reason}</td><td className="r num">{c.counts.sales}</td><td className="r num">{c.counts.total}</td>
                {canRestore && <td className="r"><button className="btn btn-ghost btn-sm" onClick={() => fileA.run(async () => setRestore({ label: `copie de l’appareil du ${frDateTime(c.at)}`, data: await localCopyData(c.id), counts: c.counts, createdAt: c.at }))}>Restaurer</button></td>}</tr>
            ))}</tbody>
          </table></div>
        ) : <p className="small">Aucune copie pour l’instant : la première est faite automatiquement quelques secondes après la connexion.</p>}
      </Card>

      <Card title="Copies dans le cloud" icon="cloud" actions={cloud && canAdd ? <button className="btn btn-ghost btn-sm" disabled={cloudA.busy} onClick={() => cloudA.run(async () => { await cloudCopy('Manuelle'); toast('Copie enregistrée dans le cloud et vérifiée'); setCloudList(await listCloudCopies()); })}><Icon name="cloud" /> Faire une copie maintenant</button> : undefined}>
        {!cloud ? <p className="small">Cet appareil n’est pas relié au cloud : reliez-le dans Paramètres → Synchronisation pour avoir une copie quotidienne en ligne.</p> : (
          <>
            {cloudA.error && <Notice kind="error">{cloudA.error}</Notice>}
            {cloudList?.length ? (
              <div className="table-wrap"><table className="t" data-testid="cloud-copies">
                <thead><tr><th>Quand</th><th>Copie</th><th>Appareil</th>{canRestore && <th />}</tr></thead>
                <tbody>{cloudList.map((c) => (
                  <tr key={c.id}><td>{frDateTime(c.created_at)}</td><td>{c.label}</td><td>{c.device}</td>
                    {canRestore && <td className="r"><button className="btn btn-ghost btn-sm" onClick={() => cloudA.run(async () => { const data = await fetchCloudCopy(c.id); setRestore({ label: `copie du cloud du ${frDateTime(c.created_at)}`, data, counts: countsOf(data), createdAt: c.created_at }); })}>Restaurer</button></td>}</tr>
                ))}</tbody>
              </table></div>
            ) : <p className="small">{cloudList ? 'Aucune copie dans le cloud pour l’instant : la première est faite automatiquement chaque jour par l’appareil d’un responsable.' : 'Chargement…'}</p>}
          </>
        )}
      </Card>

      <Card title="Transférer vers un autre appareil" icon="send">
        <ol className="small stack-sm">
          <li><b>Avec Internet (conseillé)</b> : sur le nouvel appareil, ouvrez RESTO-1, cliquez « Relier cet appareil » et saisissez le compte cloud du restaurant. Tout arrive et reste à jour.</li>
          <li><b>Sans Internet</b> : téléchargez ici un fichier de sauvegarde, copiez-le sur le nouvel appareil, ouvrez RESTO-1 et cliquez « Installer depuis un fichier de sauvegarde ».</li>
        </ol>
      </Card>

      {restore && <RestoreSheet restore={restore} current={counts} onClose={() => setRestore(null)} />}
      {!canRestore && !canReset && <p className="small muted">Pour restaurer une sauvegarde, demandez au Super Administrateur.</p>}
      <p className="small muted">État actuel : <Badge>{countsText(counts)}</Badge></p>
    </div>
  );
}

/** Remises à zéro (Super Administrateur) : dans Paramètres › Système, comme TSENA-1. */
export function ResetCard() {
  const can = useCan();
  useTable('sales'); useTable('expenses'); useTable('payouts'); useTable('users');
  const counts = countsOf();
  const [reset, setReset] = useState<'operations' | 'all' | null>(null);
  if (!can('system.reset')) return null;
  return (
    <>
        <Card title="Remises à zéro (Super Administrateur)" icon="alert">
          <Notice kind="warn">Ces actions effacent des données sur cet appareil et sur tous les appareils reliés. Une sauvegarde est faite automatiquement juste avant, et vous pourrez la restaurer.</Notice>
          <div className="stack-sm">
            <div className="row-between wrap"><div><b>Effacer les opérations</b><div className="small muted">Ventes, dépenses, caisse, versements et menus du jour. Comptes, menus, prix, catégories et paramètres sont gardés.</div></div>
              <button className="btn btn-ghost danger" onClick={() => setReset('operations')}><Icon name="trash" /> Effacer les opérations…</button></div>
            <div className="row-between wrap"><div><b>Tout effacer</b><div className="small muted">Retour au premier lancement : aucun compte, aucune donnée. Le journal d’activité est gardé.</div></div>
              <button className="btn btn-ghost danger" onClick={() => setReset('all')}><Icon name="trash" /> Tout effacer…</button></div>
          </div>
        </Card>
      {reset === 'operations' && (
        <StrongConfirm title="Effacer les opérations" phrase={PHRASES.operations} danger button="Effacer les opérations" onClose={() => setReset(null)}
          onConfirm={async (pwd, typed) => { await resetOperations(pwd, typed); setReset(null); toast('Opérations effacées (sauvegarde faite juste avant)'); }}>
          <Notice kind="error">Seront effacés : {counts.sales} vente(s), {counts.expenses} dépense(s) ou recette(s), {counts.payouts} versement(s), {counts.closings} journée(s) de caisse et les menus du jour.</Notice>
        </StrongConfirm>
      )}
      {reset === 'all' && (
        <StrongConfirm title="Tout effacer" phrase={PHRASES.all} danger button="Tout effacer" onClose={() => setReset(null)}
          onConfirm={async (pwd, typed) => { await resetAll(pwd, typed); }}>
          <Notice kind="error">Tout sera effacé : {countsText(counts)}, ainsi que les paramètres du restaurant. RESTO-1 reviendra au premier lancement et il faudra recréer le compte Super Administrateur.</Notice>
        </StrongConfirm>
      )}
    </>
  );
}

/** Fichier protégé : demande son mot de passe avant d'afficher son contenu. */
function UnlockSheet({ file, onClose, onOpen }: { file: File; onClose: () => void; onOpen: (b: Awaited<ReturnType<typeof readBackup>>) => void }) {
  const [pwd, setPwd] = useState('');
  const a = useAction();
  return (
    <Sheet title="Fichier protégé" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => onOpen(await readBackup(file, pwd))); }}>
        <p className="small">Ce fichier de sauvegarde est protégé. Saisissez le mot de passe choisi au moment du téléchargement.</p>
        <PasswordInput label="Mot de passe du fichier" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="off" />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" disabled={!pwd || a.busy}>Ouvrir le fichier</button></div>
      </form>
    </Sheet>
  );
}

/** Restauration : par défaut on complète (rien d'existant n'est remplacé) ; « revenir exactement » retire ce qui a été fait depuis.
 *  Les actions faites depuis la sauvegarde sont montrées avant de confirmer (comme TSENA-1). */
function RestoreSheet({ restore, current, onClose }: { restore: { label: string; data: Data; counts: ReturnType<typeof countsOf>; createdAt?: string }; current: ReturnType<typeof countsOf>; onClose: () => void }) {
  const [mode, setMode] = useState<RestoreMode>('complete');
  const plan = restorePlan(restore.data, restore.createdAt);
  return (
    <StrongConfirm title="Restaurer une sauvegarde" phrase={PHRASES.restore} button="Restaurer" danger={mode === 'replace'} onClose={onClose}
      onConfirm={async (pwd, typed) => { const n = await restoreData(restore.data, restore.label, pwd, typed, mode); onClose(); toast(mode === 'replace' ? 'Sauvegarde restaurée' : `Sauvegarde restaurée : ${n} fiche(s) remise(s)`); }}>
      <p>Sauvegarde : <b>{restore.label}</b></p>
      <p className="small" data-testid="restore-preview">Elle contient {countsText(restore.counts)}.</p>
      <div className="choice-list" role="radiogroup" aria-label="Façon de restaurer">
        <label className={`choice ${mode === 'complete' ? 'is-on' : ''}`}>
          <input type="radio" name="rmode" checked={mode === 'complete'} onChange={() => setMode('complete')} />
          <span className="choice-text"><strong>Compléter (conseillé)</strong><span className="small muted">Remet seulement ce qui manque aujourd’hui ({plan.missing} fiche(s)). Tout ce qui existe est gardé, y compris {plan.added} fiche(s) créée(s) après la sauvegarde et {plan.newer} fiche(s) modifiée(s) depuis.</span></span>
        </label>
        <label className={`choice ${mode === 'replace' ? 'is-on' : ''}`}>
          <input type="radio" name="rmode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
          <span className="choice-text"><strong>Revenir exactement à la sauvegarde</strong><span className="small muted">Les données actuelles ({countsText(current)}) sont remplacées : ce qui a été saisi ou modifié après la sauvegarde est retiré, sur tous les appareils reliés.</span></span>
        </label>
      </div>
      {restore.createdAt && (
        <details data-testid="restore-since" open={mode === 'replace'}>
          <summary className="small"><b>{plan.since.length} action(s) faite(s) depuis cette sauvegarde</b>{mode === 'replace' ? ' : elles seront annulées' : ' : elles sont gardées'}</summary>
          {plan.since.length ? <ul className="small plain stack-sm">{plan.since.slice(0, 12).map((x) => <li key={x.id}>{frDateTime(x.at)} · {x.userName ?? '—'} · {x.details}</li>)}{plan.since.length > 12 && <li className="muted">… et {plan.since.length - 12} autre(s) (voir le Journal d’activité).</li>}</ul> : <p className="small muted">Aucune action notée depuis.</p>}
        </details>
      )}
      <p className="small muted">Le journal d’activité est toujours gardé.</p>
    </StrongConfirm>
  );
}
