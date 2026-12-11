// Mon compte : profil, mot de passe, code de récupération, cet appareil, installation, déconnexion.
import { useState } from 'react';
import { hasPin, logout, regenerateRecoveryCode, roleOf, setPin, useCan, useCurrentUser } from '../lib/auth';
import { checkDeviceCode, defaultDeviceCode } from '../lib/sales';
import { setMeta, useMeta } from '../lib/db';
import { SUPERADMIN_ROLE, perm } from '../lib/permissions';
import { isStandalone, platform, promptInstall, useInstallState } from '../lib/install';
import { Icon } from '../ui/icons';
import { Card, Notice, PasswordInput, TextInput, toast, useAction } from '../ui/kit';
import { ChangePasswordForm } from './Auth';

export function AccountPage({ onRecoveryCode }: { onRecoveryCode: (code: string) => void }) {
  const u = useCurrentUser()!;
  const deviceName = useMeta<string>('deviceName', '');
  const [name, setName] = useState(deviceName);
  const deviceId = useMeta<string>('deviceId', '');
  const savedCode = useMeta<string>('deviceCode', '') || defaultDeviceCode(deviceId);
  const [code, setCode] = useState(savedCode);
  const can = useCan();
  const [pwd, setPwd] = useState('');
  const a = useAction();
  return (
    <div className="page">
      <header className="page-head"><h1>Mon compte</h1></header>
      <div className="grid2">
        <Card title="Profil" icon="user" actions={<button className="btn btn-ghost" onClick={() => logout()}><Icon name="logout" /> Se déconnecter</button>}>
          <dl className="kv">
            <dt>Nom</dt><dd>{u.fullName}</dd>
            <dt>Nom d'utilisateur</dt><dd>{u.username}</dd>
            <dt>Rôle</dt><dd>{roleOf(u)?.name}</dd>
          </dl>
        </Card>
        <Card title="Changer mon mot de passe" icon="key">
          <ChangePasswordForm onDone={() => toast('Mot de passe changé')} />
        </Card>
        {u.roleId === SUPERADMIN_ROLE && (
          <Card title="Code de récupération" icon="shield">
            <p className="muted">Un nouveau code remplace l'ancien, qui ne fonctionnera plus. Utile si vous l'avez perdu ou s'il a été vu par quelqu'un.</p>
            <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const code = await regenerateRecoveryCode(pwd); setPwd(''); onRecoveryCode(code); }); }}>
              <PasswordInput label="Votre mot de passe" value={pwd} onChange={(e) => setPwd(e.target.value)} required autoComplete="current-password" />
              {a.error && <Notice kind="error">{a.error}</Notice>}
              <div><button className="btn btn-ghost" disabled={a.busy}>Créer un nouveau code</button></div>
            </form>
          </Card>
        )}
        <PinCard userId={u.id} />
        <Card title="Cet appareil" icon="phone">
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); await setMeta('deviceName', name.trim() || deviceName); toast('Nom de l’appareil enregistré'); }}>
            <TextInput label="Nom de l'appareil" value={name} onChange={(e) => setName(e.target.value)} hint="Apparaît dans le journal des connexions. Ex. : Caisse comptoir, Tablette gérante." />
            <div><button className="btn btn-ghost">Enregistrer le nom</button></div>
          </form>
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); const v = code.trim().toUpperCase(); const err = checkDeviceCode(v); if (err) return toast(err, 'error'); await setMeta('deviceCode', v); setCode(v); toast('Code de caisse enregistré'); }}>
            <TextInput label="Code de caisse (début des numéros de ticket)" value={code} disabled={!can(perm('company', 'edit'))} maxLength={4} onChange={(e) => setCode(e.target.value.toUpperCase())}
              hint={`Tickets numérotés ${savedCode}-000001, ${savedCode}-000002… Donnez un code différent à chaque appareil qui encaisse (C1, C2…).`} />
            {can(perm('company', 'edit')) && <div><button className="btn btn-ghost">Enregistrer le code</button></div>}
          </form>
        </Card>
        <InstallCard />
        <Card title="À propos" icon="info">
          <p>RESTO-1 · version {__APP_VERSION__}</p>
          <div><a className="btn btn-ghost" href="#/credits" data-testid="credits-link">Crédits photos</a></div>
        </Card>
      </div>
    </div>
  );
}

export function InstallCard() {
  const st = useInstallState();
  if (isStandalone()) return <Card title="Application installée" icon="download"><Notice kind="ok">RESTO-1 est installé sur cet appareil.</Notice></Card>;
  const p = platform();
  return (
    <Card title="Installer RESTO-1 sur cet appareil" icon="download">
      <p className="muted">Une fois installé, RESTO-1 s'ouvre depuis l'écran d'accueil ou le bureau, comme une application, même sans Internet.</p>
      {st.canPrompt ? (
        <button className="btn btn-primary" onClick={() => promptInstall()}><Icon name="download" /> Installer maintenant</button>
      ) : p === 'ios' ? (
        <ol className="bullets"><li>Ouvrez cette page dans <b>Safari</b>.</li><li>Touchez le bouton <b>Partager</b> (carré avec une flèche vers le haut).</li><li>Choisissez <b>Sur l'écran d'accueil</b>, puis <b>Ajouter</b>.</li></ol>
      ) : p === 'android' ? (
        <ol className="bullets"><li>Ouvrez cette page dans <b>Chrome</b>.</li><li>Touchez le menu <b>⋮</b> en haut à droite.</li><li>Choisissez <b>Installer l'application</b> (ou <b>Ajouter à l'écran d'accueil</b>).</li></ol>
      ) : (
        <ol className="bullets"><li>Ouvrez cette page dans <b>Chrome</b> ou <b>Edge</b>.</li><li>Cliquez l'icône d'installation à droite de la barre d'adresse (écran avec une flèche).</li><li>Confirmez avec <b>Installer</b>.</li></ol>
      )}
    </Card>
  );
}

/** Code PIN pour déverrouiller vite l'écran sur cet appareil (comme TSENA-1). */
function PinCard({ userId }: { userId: string }) {
  useMeta('pins', {});
  const has = hasPin(userId);
  const [pin, setPinV] = useState(''); const [pin2, setPin2] = useState(''); const [pwd, setPwd] = useState('');
  const a = useAction();
  const done = (msg: string) => { setPinV(''); setPin2(''); setPwd(''); toast(msg); };
  return (
    <Card title="Code PIN de déverrouillage" icon="lock">
      <p className="muted">Après une pause, l’écran se verrouille. Avec un code PIN (4 à 6 chiffres), vous le déverrouillez plus vite sur <b>cet appareil</b>. La connexion demande toujours le mot de passe. Après 5 codes faux, le PIN est désactivé.</p>
      {has && <Notice kind="ok">Un code PIN est actif sur cet appareil.</Notice>}
      <form className="stack" data-testid="pin-form" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
        if (pin !== pin2) throw new Error('Les deux codes PIN ne sont pas identiques.');
        await setPin(pwd, pin); done('Code PIN enregistré sur cet appareil');
      }); }}>
        <TextInput label={has ? 'Nouveau code PIN' : 'Code PIN'} value={pin} onChange={(e) => setPinV(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" type="password" autoComplete="off" required />
        <TextInput label="Le même code, une deuxième fois" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" type="password" autoComplete="off" required />
        <PasswordInput label="Votre mot de passe" value={pwd} onChange={(e) => setPwd(e.target.value)} required autoComplete="current-password" />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-wrap">
          <button className="btn btn-ghost" disabled={a.busy}>{has ? 'Changer le code PIN' : 'Choisir ce code PIN'}</button>
          {has && <button type="button" className="btn btn-ghost" disabled={a.busy || !pwd} onClick={() => a.run(async () => { await setPin(pwd, null); done('Code PIN retiré'); })}>Retirer le code PIN</button>}
        </div>
      </form>
    </Card>
  );
}
