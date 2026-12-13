// Écrans hors session : premier lancement, connexion, mot de passe oublié, code de récupération,
// verrouillage après inactivité, changement de mot de passe imposé.
import { isStandalone, platform } from '../lib/install';
import { useState, type FormEvent, type ReactNode } from 'react';
import { RESET_GRANT_MIN, checkPasswordStrength, checkUsername, changeOwnPassword, firstLaunchSetup, hasPin, login, logout, recoverWithCode, recoverWithEmailGrant, resetGrant, unlock, unlockWithPin, type User } from '../lib/auth';
import { maskEmail, sendResetLink } from '../lib/emailReset';
import { getCloud } from '../lib/sync';
import { shrinkImage, useCompany } from '../lib/settings';
import { get, setMeta, useMeta, useTable } from '../lib/db';
import { CreditsList } from './Credits';
import { InstallBanner, InstallButton, InstallPanel } from '../ui/installBanner';
import { DishPhoto } from '../ui/dish';
import { Icon } from '../ui/icons';
import { Notice, Sheet, PasswordInput, TextInput, useAction } from '../ui/kit';
import { CloudJoinForm } from './Cloud';
import { countsText, readBackup, restoreOnNewDevice, type BackupFile } from '../lib/backup';
import { frDateTime } from '../lib/format';

// ---------- Nouvel appareil : installation depuis un fichier de sauvegarde ----------
function InstallFromFile({ onBack }: { onBack: () => void }) {
  const [b, setB] = useState<BackupFile | null>(null);
  const a = useAction();
  return (
    <div className="stack">
      <h1>Installer depuis une sauvegarde</h1>
      <p>Choisissez le fichier de sauvegarde RESTO-1 copié depuis l’autre appareil. Les comptes et les données seront repris, puis chacun se connecte avec son identifiant habituel.</p>
      <label className="btn btn-ghost">
        <Icon name="upload" /> Choisir le fichier
        <input type="file" accept=".json,application/json" hidden data-testid="install-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) a.run(async () => setB(await readBackup(f))); }} />
      </label>
      {b && <Notice kind="ok"><b>{b.company}</b> : sauvegarde du {frDateTime(b.createdAt)}, faite par {b.createdBy}. Elle contient {countsText(b.counts)}.</Notice>}
      {a.error && <Notice kind="error">{a.error}</Notice>}
      <div className="row-end">
        <button type="button" className="btn btn-ghost" onClick={onBack}>Retour</button>
        <button className="btn btn-primary" disabled={!b || a.busy} onClick={() => b && a.run(() => restoreOnNewDevice(b))}>Installer ces données</button>
      </div>
    </div>
  );
}

// ---------- Premier lancement ----------
export function SetupWizard({ onCreated }: { onCreated: (code: string) => void }) {
  const [step, setStep] = useState(0);
  const [restaurantName, setRestaurantName] = useState('');
  const [logo, setLogo] = useState<string | undefined>();
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const a = useAction();
  const steps = ['Bienvenue', 'Restaurant', 'Super Administrateur'];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      if (password !== confirm) throw new Error('Les deux mots de passe ne sont pas identiques.');
      const { recoveryCode } = await firstLaunchSetup({ restaurantName, fullName, username, password, logo });
      onCreated(recoveryCode);
    });
  };

  return (
    <EntryLayout cloud={false}>
      <div className="auth-card login-card">
        <h2>Premier lancement</h2>
        <ol className="steps" aria-label="Étapes">
          {steps.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>{i < step ? <Icon name="check" size={16} /> : i + 1}<span>{s}</span></li>)}
        </ol>

        {step === 0 && (
          <div className="stack">
            <h1>Bienvenue dans RESTO-1</h1>
            <p>Nous allons préparer le logiciel en deux étapes : le nom de votre restaurant, puis votre compte <b>Super Administrateur</b>, qui a tous les droits.</p>
            <Notice>Il n'existe aucun mot de passe par défaut : vous choisissez le vôtre maintenant. Vous recevrez ensuite un <b>code de récupération</b> à garder en lieu sûr.</Notice>
            <button className="btn btn-primary btn-lg" onClick={() => setStep(1)}>Commencer</button>
            <button className="btn btn-outline-brand" onClick={() => setStep(-1)}><Icon name="cloud" /> Relier cet appareil au cloud</button>
            <p className="small muted center">Pour un restaurant qui utilise déjà RESTO-1 sur un autre appareil.</p>
            {platform() === 'ios' && isStandalone() && <Notice kind="info"><span data-testid="ios-separate-data">Sur iPad et iPhone, l’application ajoutée à l’écran d’accueil a ses propres données, séparées de celles de Safari. Si RESTO-1 est déjà utilisé dans Safari ou sur un autre appareil, touchez <b>Relier cet appareil au cloud</b> pour retrouver les comptes et les données, au lieu de « Commencer ».</span></Notice>}
            <button className="link" onClick={() => setStep(-2)}>Installer depuis un fichier de sauvegarde</button>
          </div>
        )}

        {step === -2 && <InstallFromFile onBack={() => setStep(0)} />}

        {step === -1 && (
          <div className="stack">
            <h1>Relier cet appareil</h1>
            <p>Saisissez le compte cloud du restaurant. Les comptes et les données arrivent sur cet appareil, puis chacun se connecte avec son identifiant habituel.</p>
            <CloudJoinForm />
            <button className="link" onClick={() => setStep(0)}>Retour</button>
          </div>
        )}

        {step === 1 && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (restaurantName.trim()) setStep(2); }}>
            <h1>Votre restaurant</h1>
            <TextInput label="Nom du restaurant" value={restaurantName} onChange={(e) => setRestaurantName(e.target.value)} required autoFocus placeholder="Ex. : Chez Fara" />
            <div className="field">
              <label>Logo (facultatif)</label>
              <div className="logo-pick">
                {logo ? <img src={logo} alt="Logo choisi" className="logo-thumb" /> : <div className="logo-thumb logo-empty"><Icon name="plate" size={28} /></div>}
                <label className="btn btn-ghost">
                  <Icon name="upload" /> Choisir une image
                  <input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setLogo(await shrinkImage(f)); }} />
                </label>
                {logo && <button type="button" className="btn btn-ghost" onClick={() => setLogo(undefined)}>Retirer</button>}
              </div>
              <div className="field-hint">Vous pourrez le changer plus tard dans les paramètres.</div>
            </div>
            <div className="row-end">
              <button type="button" className="btn btn-ghost" onClick={() => setStep(0)}>Retour</button>
              <button className="btn btn-primary" disabled={!restaurantName.trim()}>Continuer</button>
            </div>
          </form>
        )}

        {step === 2 && (
          <form className="stack" onSubmit={submit}>
            <h1>Compte Super Administrateur</h1>
            <TextInput label="Votre nom" value={fullName} onChange={(e) => setFullName(e.target.value)} required autoFocus autoComplete="name" />
            <TextInput label="Nom d'utilisateur" value={username} onChange={(e) => setUsername(e.target.value)} required autoCapitalize="off" autoCorrect="off" autoComplete="username"
              hint="Servira pour se connecter. Ex. : patron, rado.admin" error={username && checkUsername(username)} />
            <PasswordInput label="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password"
              hint="8 caractères au moins, avec des lettres et des chiffres." error={password && checkPasswordStrength(password, username)} />
            <PasswordInput label="Confirmez le mot de passe" value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="new-password"
              error={confirm && confirm !== password ? 'Les deux mots de passe ne sont pas identiques.' : null} />
            {a.error && <Notice kind="error">{a.error}</Notice>}
            <div className="row-end">
              <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>Retour</button>
              <button className="btn btn-primary" disabled={a.busy}>{a.busy ? 'Création…' : 'Créer le compte'}</button>
            </div>
          </form>
        )}
      </div>
    </EntryLayout>
  );
}

// ---------- Code de récupération (affiché une seule fois) ----------
export function RecoveryCodeScreen({ code, onDone, title = 'Votre code de récupération' }: { code: string; onDone: () => void; title?: string }) {
  const [ok, setOk] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <EntryLayout cloud={false}>
      <div className="auth-card login-card stack">
        <h2>{title}</h2>
        <p>Si vous oubliez votre mot de passe, ce code permet de le remplacer. <b>Il ne sera plus jamais affiché.</b> Notez-le sur papier et rangez-le en lieu sûr, loin du restaurant si possible.</p>
        <div className="recovery-code" data-testid="recovery-code">{code}</div>
        <div className="row-wrap">
          <button className="btn btn-ghost" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { /* */ } }}><Icon name="check" /> {copied ? 'Copié' : 'Copier'}</button>
          <button className="btn btn-ghost" onClick={() => window.print()}><Icon name="printer" /> Imprimer</button>
        </div>
        <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> J'ai noté ce code en lieu sûr</label>
        <button className="btn btn-primary btn-lg" disabled={!ok} onClick={onDone}>Terminer</button>
      </div>
    </EntryLayout>
  );
}

// ---------- Connexion ----------
export function LoginScreen({ onRecovered }: { onRecovered: (code: string) => void }) {
  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pwd2, setPwd2] = useState('');
  const a = useAction();

  if (mode === 'forgot') {
    return (
      <EntryLayout>
        <form className="auth-card login-card stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
          if (password !== pwd2) throw new Error('Les deux mots de passe ne sont pas identiques.');
          onRecovered(await recoverWithCode(username, code, password));
        }); }}>
          <h2>Mot de passe oublié</h2>
          <EmailForgot username={username} setUsername={setUsername} />
          <Notice>
            <b>Vendeurs, gérante, responsables :</b> demandez à un administrateur de réinitialiser votre mot de passe.<br />
            <b>Super Administrateur :</b> utilisez le code de récupération reçu au premier lancement.
          </Notice>
          <h3 className="h3">Avec le code de récupération</h3>
          <TextInput label="Nom d'utilisateur" value={username} onChange={(e) => setUsername(e.target.value)} required autoCapitalize="off" autoCorrect="off" />
          <TextInput label="Code de récupération" value={code} onChange={(e) => setCode(e.target.value)} required autoCapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX" />
          <PasswordInput label="Nouveau mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" error={password && checkPasswordStrength(password, username)} />
          <PasswordInput label="Confirmez le nouveau mot de passe" value={pwd2} onChange={(e) => setPwd2(e.target.value)} required autoComplete="new-password" />
          {a.error && <Notice kind="error">{a.error}</Notice>}
          <div className="row-end">
            <button type="button" className="btn btn-ghost" onClick={() => { setMode('login'); a.setError(null); setPassword(''); }}>Retour</button>
            <button className="btn btn-primary" disabled={a.busy}>Remplacer le mot de passe</button>
          </div>
        </form>
      </EntryLayout>
    );
  }

  return (
    <EntryLayout>
          <form className="auth-card login-card lg-login stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await login(username, password); }); }}>
            <h2>Connexion</h2>
            <ResetErrorNotice />
            <TextInput label="Nom d'utilisateur" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus autoCapitalize="off" autoCorrect="off" autoComplete="username" />
            <PasswordInput label="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
            {a.error && <Notice kind="error">{a.error}</Notice>}
            <button className="btn btn-primary btn-lg" disabled={a.busy}>{a.busy ? 'Connexion…' : 'Se connecter'}</button>
            <button type="button" className="link" onClick={() => { setMode('forgot'); a.setError(null); setPassword(''); }}>Mot de passe oublié ?</button>
          </form>
    </EntryLayout>
  );
}

/** Partie gauche, sur la composition du modèle : fond bordeaux limité par une diagonale, large bande de photos
 *  en haut, filet crème parallèle, assiettes vues de dessus en cercles, grande pilule avec le plat vedette, feuilles. */
function LoginArt() {
  // Visuels des affiches du restaurant (public/photos/restaurant), recadrés sur les plats, gardés hors ligne.
  const url = (slug: string) => `./photos/restaurant/${slug}.webp`;
  const plate = (slug: string, name: string) => <DishPhoto item={{ name, photo: url(slug) }} round />;
  return (
    <div className="lg-art" aria-hidden="true">
      <div className="lg-bg" />
      <div className="lg-el lg-strip">
        {['jus-naturel', 'nem', 'cotelette', 'sambos', 'frites'].map((s) => <DishPhoto key={s} item={{ name: s, photo: url(s) }} />)}
      </div>
      <span className="lg-el lg-line" />
      <div className="lg-el lg-pill" />
      <div className="lg-el lg-c c1">{plate('henakisoa-ravitoto', 'Henakisoa sy ravitoto')}</div>
      <div className="lg-el lg-c c2">{plate('saosisy', 'Saosisy vao mafana')}</div>
      <div className="lg-el lg-c c4">{plate('vorona-henakisoa', 'Vorona sy henakisoa')}</div>
      <div className="lg-el lg-c cbig">{plate('tilapia-vary', 'Tilapia sauce et riz')}</div>
      <Leaf className="lg-el lg-leaf l1" />
      <Leaf className="lg-el lg-leaf l2" />
    </div>
  );
}

function Leaf({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 64 40" aria-hidden="true">
      <path d="M2 22C14 4 40 -2 62 10C48 30 22 38 2 22Z" fill="#4E8B3A" />
      <path d="M2 22C14 4 40 -2 62 10C44 16 22 20 2 22Z" fill="#6FAE4F" />
      <path d="M4 22C22 18 42 14 60 10" stroke="#2F5E22" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Partie droite, en haut : logo et nom du restaurant en police manuscrite. */
function LoginHead() {
  const c = useCompany();
  const named = c.name && c.name !== 'Mon restaurant' ? c.name : 'RESTO-1';
  return (
    <div className="lg-head">
      <div className="lb-head">
        {c.logo && <img className="lb-logo" src={c.logo} alt="" />}
        <h1 className="lb-name" style={{ ['--nf' as string]: Math.min(1, 11 / Math.max(named.length, 1)) }}>{named}</h1>
      </div>
    </div>
  );
}

/** Mise en page commune des écrans d'entrée (premier lancement, connexion, écran verrouillé, mot de passe oublié…),
 *  sur le modèle : composition photo bordeaux à gauche, panneau crème à droite, toujours aux couleurs bordeaux. */
function EntryLayout({ children, cloud = true, install = true }: { children: ReactNode; cloud?: boolean; install?: boolean }) {
  return (
    <div className="auth-page login-page">
      {install && <InstallBanner />}
      <div className="login-wrap" data-testid="login-banner">
        <LoginArt />
        <div className="lg-panel motif">
          <LoginHead />
          {children}
          {cloud && <CloudJoinButton />}
          <LoginFoot install={install} />
        </div>
      </div>
    </div>
  );
}

/** Bouton « Relier cet appareil au cloud », visible tant que l'appareil n'est pas relié. */
function CloudJoinButton() {
  const linked = useMeta('cloud', null);
  const [open, setOpen] = useState(false);
  if (linked) return null;
  return (
    <>
      <button type="button" className="btn btn-outline-brand lg-cloud" data-testid="login-cloud" onClick={() => setOpen(true)}><Icon name="cloud" /> Relier cet appareil au cloud</button>
      {open && <Sheet title="Relier cet appareil au cloud" onClose={() => setOpen(false)}>
        <p className="small muted">Saisissez le compte cloud du restaurant (le même sur tous les appareils). Les comptes et les données arrivent sur cet appareil, puis chacun se connecte avec son identifiant habituel.</p>
        <CloudJoinForm onDone={() => setOpen(false)} />
      </Sheet>}
    </>
  );
}

/** Partie droite, en bas : contact et adresse (Paramètres), crédits des photos. */
function LoginFoot({ install = true }: { install?: boolean }) {
  const c = useCompany();
  const [credits, setCredits] = useState(false);
  return (
    <div className="lg-foot">
      <div className="lb-contact" data-testid="login-contact">
        <span><b>Contact :</b> {c.phone?.trim() || <i className="lb-empty">à renseigner dans Paramètres</i>}</span>
        <span><b>Adresse :</b> {c.address?.trim() || <i className="lb-empty">à renseigner dans Paramètres</i>}</span>
      </div>
      <div className="lg-links">
        <button type="button" className="link small lg-credits" onClick={() => setCredits(true)}>Crédits photos</button>
      </div>
      {install && <InstallButton className="btn btn-ghost btn-sm lg-install" />}
      {credits && <Sheet title="Crédits photos" onClose={() => setCredits(false)}><CreditsList /></Sheet>}

    </div>
  );
}

// ---------- Écran verrouillé ----------
export function LockScreen({ user }: { user: User }) {
  useMeta('pins', {});
  const pin = hasPin(user.id);
  const [usePwd, setUsePwd] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const a = useAction();
  const withPin = pin && !usePwd;
  return (
    <EntryLayout>
      <form className="auth-card login-card stack" data-testid="lock-screen" onSubmit={(e) => { e.preventDefault(); a.run(async () => { if (withPin) { try { await unlockWithPin(code); } finally { setCode(''); } } else await unlock(password); }); }}>
        <h2>Écran verrouillé</h2>
        <div className="lock-user"><span className="lock-avatar"><Icon name="user" /></span><div><b>{user.fullName}</b><div className="small muted">{user.username} · verrouillé après inactivité</div></div></div>
        {withPin
          ? <TextInput label="Code PIN" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required autoFocus inputMode="numeric" autoComplete="off" type="password" />
          : <PasswordInput label="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus autoComplete="current-password" />}
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <button className="btn btn-primary btn-lg" disabled={a.busy || (withPin && code.length < 4)}>Déverrouiller</button>
        {pin && <button type="button" className="link" onClick={() => { setUsePwd(!usePwd); a.setError(null); }}>{usePwd ? 'Utiliser mon code PIN' : 'Utiliser mon mot de passe'}</button>}
        <button type="button" className="link" onClick={() => logout()}>Changer d'utilisateur</button>
      </form>
    </EntryLayout>
  );
}

/** Mot de passe oublié : lien envoyé à l'e-mail du compte cloud (si l'appareil est relié au cloud). */
function EmailForgot({ username, setUsername }: { username: string; setUsername: (v: string) => void }) {
  const cfg = getCloud();
  const a = useAction();
  const [sentTo, setSentTo] = useState<string | null>(null);
  if (!cfg) return null;
  return (
    <div className="email-forgot stack-s" data-testid="email-forgot">
      <h3 className="h3">Par e-mail</h3>
      {sentTo ? <Notice kind="ok">E-mail envoyé à <b>{sentTo}</b>. Ouvrez-le <b>sur cet appareil</b> et touchez le lien, dans l’heure : vous pourrez choisir un nouveau mot de passe. Pensez à regarder dans les spams.</Notice> : <>
        <p className="small muted">Un lien est envoyé à l’adresse du compte cloud du restaurant ({maskEmail(cfg.email)}). La personne qui reçoit cet e-mail autorise la réinitialisation.</p>
        <TextInput label="Nom d'utilisateur" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="off" autoCorrect="off" />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <button type="button" className="btn btn-ghost" disabled={a.busy || !username} onClick={() => a.run(async () => setSentTo(await sendResetLink(username)))}><Icon name="send" /> Recevoir un lien par e-mail</button>
      </>}
    </div>
  );
}

function ResetErrorNotice() {
  const err = useMeta<string | null>('resetError', null);
  if (!err) return null;
  return <div className="stack-s"><Notice kind="error">{err}</Notice><button type="button" className="link" onClick={() => setMeta('resetError', null)}>Fermer ce message</button></div>;
}

/** Retour par le lien de l'e-mail : choisir un nouveau mot de passe (30 minutes). */
export function EmailResetScreen() {
  useMeta('resetGranted', null);
  const g = resetGrant();
  const u = g ? get<User>('users', g.userId) : undefined;
  const [p1, setP1] = useState(''); const [p2, setP2] = useState('');
  const a = useAction();
  return (
    <EntryLayout cloud={false}>
      <form className="auth-card login-card stack" data-testid="email-reset" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
        if (p1 !== p2) throw new Error('Les deux mots de passe ne sont pas identiques.');
        await recoverWithEmailGrant(p1);
      }); }}>
        <h2>Nouveau mot de passe</h2>
        <Notice kind="ok">Lien vérifié. Choisissez un nouveau mot de passe pour <b>{u?.fullName ?? '?'}</b> ({u?.username}), dans les {RESET_GRANT_MIN} minutes.</Notice>
        <PasswordInput label="Nouveau mot de passe" value={p1} onChange={(e) => setP1(e.target.value)} required autoComplete="new-password" error={p1 && u ? checkPasswordStrength(p1, u.username) : null} />
        <PasswordInput label="Confirmez le nouveau mot de passe" value={p2} onChange={(e) => setP2(e.target.value)} required autoComplete="new-password" />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end">
          <button type="button" className="btn btn-ghost" onClick={() => setMeta('resetGranted', null)}>Annuler</button>
          <button className="btn btn-primary" disabled={a.busy}>Enregistrer et me connecter</button>
        </div>
      </form>
    </EntryLayout>
  );
}

// ---------- Changement de mot de passe (formulaire réutilisé) ----------
export function ChangePasswordForm({ onDone, submitLabel = 'Changer le mot de passe' }: { onDone?: () => void; submitLabel?: string }) {
  const [oldPwd, setOld] = useState('');
  const [pwd, setPwd] = useState('');
  const [pwd2, setPwd2] = useState('');
  const a = useAction();
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
      if (pwd !== pwd2) throw new Error('Les deux mots de passe ne sont pas identiques.');
      await changeOwnPassword(oldPwd, pwd);
      setOld(''); setPwd(''); setPwd2('');
      onDone?.();
    }); }}>
      <PasswordInput label="Mot de passe actuel" value={oldPwd} onChange={(e) => setOld(e.target.value)} required autoComplete="current-password" />
      <PasswordInput label="Nouveau mot de passe" value={pwd} onChange={(e) => setPwd(e.target.value)} required autoComplete="new-password" hint="8 caractères au moins, avec des lettres et des chiffres." error={pwd && checkPasswordStrength(pwd)} />
      <PasswordInput label="Confirmez le nouveau mot de passe" value={pwd2} onChange={(e) => setPwd2(e.target.value)} required autoComplete="new-password" error={pwd2 && pwd2 !== pwd ? 'Les deux mots de passe ne sont pas identiques.' : null} />
      {a.error && <Notice kind="error">{a.error}</Notice>}
      <div><button className="btn btn-primary" disabled={a.busy}>{submitLabel}</button></div>
    </form>
  );
}

export function ForcedPasswordChange({ user }: { user: User }) {
  return (
    <EntryLayout cloud={false}>
      <div className="auth-card login-card stack">
        <h2>Nouveau mot de passe obligatoire</h2>
        <p>Bonjour <b>{user.fullName}</b>. Votre mot de passe est provisoire : choisissez votre mot de passe personnel pour continuer.</p>
        <ChangePasswordForm submitLabel="Enregistrer mon mot de passe" />
        <button type="button" className="link" onClick={() => logout()}>Se déconnecter</button>
      </div>
    </EntryLayout>
  );
}

// ---------- Page d'installation (premier passage dans le navigateur) ----------
/** Même composition que la connexion : photos à gauche, panneau crème et titre manuscrit à droite. */
export function InstallScreen({ onSkip }: { onSkip: () => void }) {
  return <EntryLayout cloud={false} install={false}><InstallPanel onSkip={onSkip} /></EntryLayout>;
}
