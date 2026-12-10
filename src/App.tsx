// Structure de l'application : écrans de connexion, puis menu + pages selon les droits.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { can, setLocked, useCurrentUser, useLocked, useNeedsSetup, type User } from './lib/auth';
import { getMeta, setMeta } from './lib/db';
import { applyUpdate, useInstallState } from './lib/install';
import { perm } from './lib/permissions';
import { useApplyAppearance, useCompany } from './lib/settings';
import { AccountPage } from './pages/Account';
import { BackupPage } from './pages/Backup';
import { CreditsPage } from './pages/Credits';
import { ForcedPasswordChange, LockScreen, LoginScreen, RecoveryCodeScreen, SetupWizard } from './pages/Auth';
import { HomePage } from './pages/Home';
import { SettingsPage } from './pages/Settings';
import { UsersPage } from './pages/Users';
import { JournalPage } from './pages/Journal';
import { MenusPage } from './pages/Menus';
import { DayMenuPage } from './pages/DayMenu';
import { PosPage } from './pages/Pos';
import { SalesPage } from './pages/Sales';
import { ExpensesPage } from './pages/Expenses';
import { DayCashPage, PayoutsPage } from './pages/Cash';
import { ReportsPage } from './pages/Reports';
import { Icon } from './ui/icons';
import { InstallBanner } from './ui/installBanner';
import { Sheet, Toasts, useOnline } from './ui/kit';

function useRoute() {
  return useSyncExternalStore((cb) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); }, () => location.hash.replace(/^#/, '') || '/');
}

interface NavItem { path: string; label: string; icon: string; show: (u: User) => boolean }
const NAV: NavItem[] = [
  { path: '/', label: 'Accueil', icon: 'home', show: () => true },
  { path: '/caisse', label: 'Caisse', icon: 'cash', show: (u) => can(u, perm('sales', 'add')) },
  { path: '/ventes', label: 'Ventes', icon: 'receipt', show: (u) => can(u, perm('sales', 'view')) },
  { path: '/depenses', label: 'Dépenses', icon: 'wallet', show: (u) => can(u, perm('expenses', 'view')) },
  { path: '/caisse-du-jour', label: 'Caisse du jour', icon: 'safe', show: (u) => can(u, perm('cash', 'view')) },
  { path: '/versements', label: 'Versements', icon: 'send', show: (u) => can(u, perm('payouts', 'view')) },
  { path: '/rapports', label: 'Rapports', icon: 'chart', show: (u) => can(u, perm('reports', 'view')) },
  { path: '/menu-du-jour', label: 'Menu du jour', icon: 'plate', show: (u) => can(u, perm('dayMenu', 'view')) },
  { path: '/menus', label: 'Menus et prix', icon: 'list', show: (u) => can(u, perm('menus', 'view')) },
  { path: '/utilisateurs', label: 'Utilisateurs', icon: 'users', show: (u) => can(u, perm('users', 'view')) },
  { path: '/sauvegardes', label: 'Sauvegardes', icon: 'shield', show: (u) => can(u, perm('backup', 'view')) },
  { path: '/journal', label: 'Journal', icon: 'journal', show: (u) => can(u, perm('audit', 'view')) },
  { path: '/parametres', label: 'Paramètres', icon: 'settings', show: (u) => can(u, perm('company', 'view')) },
  { path: '/compte', label: 'Mon compte', icon: 'user', show: () => true },
];

/** Verrouille l'écran après la durée d'inactivité choisie dans les paramètres. */
function useAutoLock(user: User | undefined, minutes: number) {
  useEffect(() => {
    if (!user || !minutes) return;
    let last = 0;
    const touch = () => { if (Date.now() - last > 15000) { last = Date.now(); setMeta('lastActivity', Date.now()); } };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const check = () => {
      if (getMeta<boolean>('locked', false)) return;
      if (Date.now() - getMeta<number>('lastActivity', Date.now()) > minutes * 60000) setLocked(true);
    };
    check();
    const t = setInterval(check, 10000);
    document.addEventListener('visibilitychange', check);
    return () => { events.forEach((e) => window.removeEventListener(e, touch)); clearInterval(t); document.removeEventListener('visibilitychange', check); };
  }, [user?.id, minutes]);
}

export function App() {
  useApplyAppearance();
  const setup = useNeedsSetup();
  const user = useCurrentUser();
  const locked = useLocked();
  const c = useCompany();
  const [code, setCode] = useState<{ code: string; title?: string } | null>(null);
  useAutoLock(user, c.autoLockMinutes);

  let screen;
  if (code) screen = <RecoveryCodeScreen code={code.code} title={code.title} onDone={() => { setCode(null); location.hash = '/'; }} />;
  else if (setup) screen = <SetupWizard onCreated={(k) => setCode({ code: k })} />;
  else if (!user) screen = <LoginScreen onRecovered={(k) => setCode({ code: k, title: 'Votre nouveau code de récupération' })} />;
  else if (locked) screen = <LockScreen user={user} />;
  else if (user.mustChangePassword) screen = <ForcedPasswordChange user={user} />;
  else screen = <Shell user={user} onRecoveryCode={(k) => setCode({ code: k, title: 'Votre nouveau code de récupération' })} />;
  return <>{screen}<UpdateBanner /><Toasts /></>;
}

function UpdateBanner() {
  const st = useInstallState();
  if (!st.update) return null;
  return <div className="update-banner"><Icon name="download" /> Une nouvelle version de RESTO-1 est prête. <button className="btn btn-primary btn-sm" onClick={applyUpdate}>Mettre à jour</button></div>;
}

function Shell({ user, onRecoveryCode }: { user: User; onRecoveryCode: (code: string) => void }) {
  const route = useRoute();
  const c = useCompany();
  const online = useOnline();
  const items = NAV.filter((n) => n.show(user));
  const credits = route === '/credits';
  const current = items.find((n) => n.path === (credits ? '/compte' : route)) ?? items[0];
  // Téléphone : 4 raccourcis en bas, le reste dans « Plus ».
  const [showMore, setShowMore] = useState(false);
  const bottom = items.length <= 5 ? items : items.slice(0, 4);
  const more = items.length <= 5 ? [] : items.slice(4);
  let page;
  if (credits) page = <CreditsPage />;
  else if (current.path === '/parametres') page = <SettingsPage />;
  else if (current.path === '/utilisateurs') page = <UsersPage />;
  else if (current.path === '/menus') page = <MenusPage />;
  else if (current.path === '/caisse') page = <PosPage />;
  else if (current.path === '/ventes') page = <SalesPage />;
  else if (current.path === '/depenses') page = <ExpensesPage />;
  else if (current.path === '/caisse-du-jour') page = <DayCashPage />;
  else if (current.path === '/versements') page = <PayoutsPage />;
  else if (current.path === '/rapports') page = <ReportsPage />;
  else if (current.path === '/menu-du-jour') page = <DayMenuPage />;
  else if (current.path === '/journal') page = <JournalPage />;
  else if (current.path === '/sauvegardes') page = <BackupPage />;
  else if (current.path === '/compte') page = <AccountPage onRecoveryCode={onRecoveryCode} />;
  else page = <HomePage />;
  return (
    <div className="shell">
      <aside className="sidebar">
        <a href="#/" className="side-brand">
          {c.logo ? <img src={c.logo} alt="" /> : <span className="side-logo"><Icon name="plate" /></span>}
          <span className="side-name">{c.name}</span>
        </a>
        <nav aria-label="Menu principal">
          {items.map((n) => <a key={n.path} href={'#' + n.path} className={n === current ? 'on' : ''} aria-current={n === current ? 'page' : undefined}><Icon name={n.icon} /> {n.label}</a>)}
        </nav>
        <div className="side-foot muted small">RESTO-1 · version {__APP_VERSION__} · <a href="#/credits">Crédits photos</a></div>
      </aside>
      <div className="main">
        <header className="topbar">
          <a href="#/" className="top-brand">{c.logo ? <img src={c.logo} alt="" /> : <Icon name="plate" />} <span>{c.name}</span></a>
          <span className={`pill ${online ? 'pill-ok' : 'pill-warn'}`} title={online ? 'Connecté à Internet' : 'Hors connexion : les données restent enregistrées sur l’appareil'}>
            <span className={`dot ${online ? 'ok' : 'warn'}`} /> {online ? 'En ligne' : 'Hors ligne'}
          </span>
          <a href="#/compte" className="top-user" aria-label="Mon compte"><Icon name="user" /> <span>{user.fullName}</span></a>
        </header>
        <main><InstallBanner />{page}</main>
      </div>
      <nav className="bottomnav" aria-label="Menu">
        {bottom.map((n) => <a key={n.path} href={'#' + n.path} className={n === current ? 'on' : ''}><Icon name={n.icon} size={22} /><span>{n.label}</span></a>)}
        {more.length > 0 && <button type="button" className={more.includes(current) ? 'on' : ''} onClick={() => setShowMore(true)}><Icon name="menu" size={22} /><span>Plus</span></button>}
      </nav>
      {showMore && (
        <Sheet title="Menu" onClose={() => setShowMore(false)}>
          <nav className="more-nav">{more.map((n) => <a key={n.path} href={'#' + n.path} className={n === current ? 'on' : ''} onClick={() => setShowMore(false)}><Icon name={n.icon} /> {n.label}</a>)}</nav>
        </Sheet>
      )}
    </div>
  );
}
