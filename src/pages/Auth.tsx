// Écrans hors session : premier lancement, connexion, mot de passe oublié, code de récupération,
// verrouillage après inactivité, changement de mot de passe imposé.
import { useState, type FormEvent } from 'react';
import { checkPasswordStrength, checkUsername, changeOwnPassword, firstLaunchSetup, login, logout, recoverWithCode, unlock, type User } from '../lib/auth';
import { shrinkImage, useCompany } from '../lib/settings';
import { useTable } from '../lib/db';
import { dayMenuOf, sellable, type MenuItem, type MenuType } from '../lib/menus';
import { BUNDLED, bundledFor, bundledUrl, photoOf } from '../lib/photos';
import { ymd } from '../lib/format';
import { DishPhoto } from '../ui/dish';
import { Icon } from '../ui/icons';
import { Notice, PasswordInput, TextInput, useAction } from '../ui/kit';
import { CloudJoinForm } from './Cloud';
import { countsText, readBackup, restoreOnNewDevice, type BackupFile } from '../lib/backup';
import { frDateTime } from '../lib/format';

function Brand({ sub }: { sub?: string }) {
  const c = useCompany();
  return (
    <div className="auth-brand">
      {c.logo ? <img src={c.logo} alt="" className="auth-logo" /> : <div className="auth-logo auth-logo-icon"><Icon name="plate" size={34} /></div>}
      <div>
        <div className="auth-title">{c.name && c.name !== 'Mon restaurant' ? c.name : 'RESTO-1'}</div>
        {sub && <div className="muted">{sub}</div>}
      </div>
    </div>
  );
}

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
    <div className="auth-page">
      <div className="auth-card">
        <Brand sub="Premier lancement" />
        <ol className="steps" aria-label="Étapes">
          {steps.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>{i < step ? <Icon name="check" size={16} /> : i + 1}<span>{s}</span></li>)}
        </ol>

        {step === 0 && (
          <div className="stack">
            <h1>Bienvenue dans RESTO-1</h1>
            <p>Nous allons préparer le logiciel en deux étapes : le nom de votre restaurant, puis votre compte <b>Super Administrateur</b>, qui a tous les droits.</p>
            <Notice>Il n'existe aucun mot de passe par défaut : vous choisissez le vôtre maintenant. Vous recevrez ensuite un <b>code de récupération</b> à garder en lieu sûr.</Notice>
            <button className="btn btn-primary btn-lg" onClick={() => setStep(1)}>Commencer</button>
            <button className="link" onClick={() => setStep(-1)}>Ce restaurant utilise déjà RESTO-1 sur un autre appareil ? Relier cet appareil</button>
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
    </div>
  );
}

// ---------- Code de récupération (affiché une seule fois) ----------
export function RecoveryCodeScreen({ code, onDone, title = 'Votre code de récupération' }: { code: string; onDone: () => void; title?: string }) {
  const [ok, setOk] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className="auth-page">
      <div className="auth-card stack">
        <Brand />
        <h1>{title}</h1>
        <p>Si vous oubliez votre mot de passe, ce code permet de le remplacer. <b>Il ne sera plus jamais affiché.</b> Notez-le sur papier et rangez-le en lieu sûr, loin du restaurant si possible.</p>
        <div className="recovery-code" data-testid="recovery-code">{code}</div>
        <div className="row-wrap">
          <button className="btn btn-ghost" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { /* */ } }}><Icon name="check" /> {copied ? 'Copié' : 'Copier'}</button>
          <button className="btn btn-ghost" onClick={() => window.print()}><Icon name="printer" /> Imprimer</button>
        </div>
        <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> J'ai noté ce code en lieu sûr</label>
        <button className="btn btn-primary btn-lg" disabled={!ok} onClick={onDone}>Terminer</button>
      </div>
    </div>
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
      <div className="auth-page">
        <form className="auth-card stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
          if (password !== pwd2) throw new Error('Les deux mots de passe ne sont pas identiques.');
          onRecovered(await recoverWithCode(username, code, password));
        }); }}>
          <Brand sub="Mot de passe oublié" />
          <Notice>
            <b>Vendeurs, gérante, responsables :</b> demandez à un administrateur de réinitialiser votre mot de passe.<br />
            <b>Super Administrateur :</b> utilisez le code de récupération reçu au premier lancement.
          </Notice>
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
      </div>
    );
  }

  return (
    <div className="auth-page login-page">
      <div className="login-wrap">
      <LoginBanner />
      <form className="auth-card login-card stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await login(username, password); }); }}>
        <h2>Connexion</h2>
        <TextInput label="Nom d'utilisateur" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus autoCapitalize="off" autoCorrect="off" autoComplete="username" />
        <PasswordInput label="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <button className="btn btn-primary btn-lg" disabled={a.busy}>{a.busy ? 'Connexion…' : 'Se connecter'}</button>
        <button type="button" className="link" onClick={() => { setMode('forgot'); a.setError(null); setPassword(''); }}>Mot de passe oublié ?</button>
      </form>
      </div>
    </div>
  );
}

/** Bandeau d'accueil : photos des plats, nom et logo du restaurant, menu du jour (ou carte), contact et adresse. */
function LoginBanner() {
  const c = useCompany();
  useTable('dayMenus');
  const menuItems = useTable<MenuItem>('menuItems');
  useTable<MenuType>('menuTypes');
  const today = ymd();
  const dm = dayMenuOf(today);
  const todays = dm ? sellable(today).flatMap((g) => g.items.map((x) => x.item)) : [];
  const actives = menuItems.filter((i) => i.active).sort((a, b) => a.order - b.order);
  const menu = (todays.length ? todays : actives).slice(0, 6);
  // Photos : d'abord les plats du menu qui en ont une, puis les photos fournies, puis des illustrations.
  const pool: { name: string; photo?: string }[] = [];
  const seen = new Set<string>();
  const push = (x: { name: string; photo?: string }) => { const k = photoOf(x) || x.name; if (!seen.has(k)) { seen.add(k); pool.push(x); } };
  [...todays, ...actives].filter((x) => photoOf(x)).forEach(push);
  BUNDLED.forEach((slug) => push({ name: slug, photo: bundledUrl(slug) }));
  [...todays, ...actives].forEach(push);
  for (const n of ['Vary sy laoka', 'Romazava', 'Mofo gasy', 'Ravitoto', 'Jus']) push({ name: n, photo: bundledFor(n) });
  const p = pool.slice(0, 5);
  const named = c.name && c.name !== 'Mon restaurant' ? c.name : 'RESTO-1';
  return (
    <section className="login-banner" data-testid="login-banner">
      <div className="lb-collage" aria-hidden="true">
        <div className="lb-band b1"><DishPhoto item={p[0]} /></div>
        <div className="lb-band b2"><DishPhoto item={p[1]} /></div>
        <div className="lb-circle c1"><DishPhoto item={p[2]} round /></div>
        <div className="lb-circle c2"><DishPhoto item={p[3]} round /></div>
        <div className="lb-circle c3"><DishPhoto item={p[4]} round /></div>
      </div>
      <div className="lb-info motif">
        <div className="lb-head">
          {c.logo && <img className="lb-logo" src={c.logo} alt="" />}
          <h1 className="lb-name">{named}</h1>
        </div>
        {menu.length > 0 && <>
          <span className="lb-pill">{todays.length ? 'Menu du jour' : 'Menu'}</span>
          <ul className="lb-menu" data-testid="login-menu">{menu.map((i) => <li key={i.id}>{i.name}</li>)}</ul>
        </>}
        {(c.phone || c.address) && (
          <div className="lb-contact">
            {c.phone && <span><b>Contact :</b> {c.phone}</span>}
            {c.address && <span><b>Adresse :</b> {c.address}</span>}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------- Écran verrouillé ----------
export function LockScreen({ user }: { user: User }) {
  const [password, setPassword] = useState('');
  const a = useAction();
  return (
    <div className="auth-page">
      <form className="auth-card stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await unlock(password); }); }}>
        <Brand sub="Écran verrouillé après inactivité" />
        <p>Session de <b>{user.fullName}</b>. Saisissez votre mot de passe pour continuer.</p>
        <PasswordInput label="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus autoComplete="current-password" />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <button className="btn btn-primary btn-lg" disabled={a.busy}>Déverrouiller</button>
        <button type="button" className="link" onClick={() => logout()}>Changer d'utilisateur</button>
      </form>
    </div>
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
    <div className="auth-page">
      <div className="auth-card stack">
        <Brand sub="Nouveau mot de passe obligatoire" />
        <p>Bonjour <b>{user.fullName}</b>. Votre mot de passe est provisoire : choisissez votre mot de passe personnel pour continuer.</p>
        <ChangePasswordForm submitLabel="Enregistrer mon mot de passe" />
        <button type="button" className="link" onClick={() => logout()}>Se déconnecter</button>
      </div>
    </div>
  );
}
