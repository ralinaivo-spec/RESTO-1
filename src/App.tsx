// Structure de l'application : écrans de connexion, puis menu + pages selon les droits.
import { useEffect, useState } from 'react';
import { can, logout, resetGrant, roleOf, setLocked, useCurrentUser, useLocked, useNeedsSetup, type User } from './lib/auth';
import { all, getMeta, setMeta, useMeta, useTable } from './lib/db';
import { newer, newsSince } from './lib/changelog';
import { syncNow, useSyncStatus } from './lib/sync';
import { applyUpdate, useInstallState } from './lib/install';
import { perm } from './lib/permissions';
import { useApplyAppearance, useCompany } from './lib/settings';
import { AccountPage } from './pages/Account';
import { CreditsPage } from './pages/Credits';
import { EmailResetScreen, ForcedPasswordChange, InstallScreen, LockScreen, LoginScreen, RecoveryCodeScreen, SetupWizard } from './pages/Auth';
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
import { InstallBanner, wantsInstallScreen } from './ui/installBanner';
import { usePrintStationWorker, useSentJobsWatcher, useStationReconnect } from './lib/print';
import { Toasts, toast, useOnline } from './ui/kit';
import { markMenuNav, navigate, restoreScroll, useBackTarget, useRoute } from './ui/nav';
import { NotifBar, NotifBell, NotificationsPage, useNotifCount } from './ui/notifications';

interface NavItem { path: string; label: string; short?: string; icon: string; group: string; show: (u: User) => boolean; mobile?: boolean }
// Menu groupé par rubriques, comme TSENA-1 (du plus utilisé au moins utilisé).
const NAV: NavItem[] = [
  { path: '/', label: 'Accueil', icon: 'home', group: '', show: () => true, mobile: true },
  { path: '/notifications', label: 'Notifications', icon: 'bell', group: '', show: () => true },
  { path: '/caisse', label: 'Caisse', icon: 'cash', group: 'Ventes', show: (u) => can(u, perm('sales', 'add')), mobile: true },
  { path: '/ventes', label: 'Ventes', icon: 'receipt', group: 'Ventes', show: (u) => can(u, perm('sales', 'view')), mobile: true },
  { path: '/caisse-du-jour', label: 'Caisse du jour', short: 'Caisse jour', icon: 'safe', group: 'Argent', show: (u) => can(u, perm('cash', 'view')), mobile: true },
  { path: '/depenses', label: 'Achats et dépenses', short: 'Dépenses', icon: 'wallet', group: 'Argent', show: (u) => can(u, perm('expenses', 'view')), mobile: true },
  { path: '/versements', label: 'Versements', icon: 'send', group: 'Argent', show: (u) => can(u, perm('payouts', 'view')) },
  { path: '/menu-du-jour', label: 'Menu du jour', icon: 'plate', group: 'Menus', show: (u) => can(u, perm('dayMenu', 'view')) },
  { path: '/menus', label: 'Menus et prix', icon: 'list', group: 'Menus', show: (u) => can(u, perm('menus', 'view')) },
  { path: '/rapports', label: 'Rapports', icon: 'chart', group: 'Analyse', show: (u) => can(u, perm('reports', 'view')), mobile: true },
  { path: '/utilisateurs', label: 'Utilisateurs', icon: 'users', group: 'Administration', show: (u) => can(u, perm('users', 'view')) },
  { path: '/journal', label: "Journal d'activité", icon: 'journal', group: 'Administration', show: (u) => can(u, perm('audit', 'view')) },
  { path: '/parametres', label: 'Paramètres', icon: 'settings', group: 'Administration', show: (u) => can(u, perm('company', 'view')) || can(u, perm('backup', 'view')) },
  { path: '/compte', label: 'Mon compte', icon: 'user', group: 'hidden', show: () => true },
  { path: '/credits', label: 'Crédits photos', icon: 'info', group: 'hidden', show: () => true },
];
const matchOf = (items: NavItem[], route: string) => [...items].sort((a, b) => b.path.length - a.path.length)
  .find((n) => (n.path === '/' ? route === '/' || route.startsWith('/?') : route === n.path || route.startsWith(n.path + '/') || route.startsWith(n.path + '?')));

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
  const [installPage, setInstallPage] = useState(wantsInstallScreen);
  useMeta('resetGranted', null);

  let screen;
  if (installPage && !user && !code) screen = <InstallScreen onSkip={() => setInstallPage(false)} />;
  else if (!user && !code && resetGrant()) screen = <EmailResetScreen />;
  else if (code) screen = <RecoveryCodeScreen code={code.code} title={code.title} onDone={() => { setCode(null); location.hash = '/'; }} />;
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

/** Voyant de synchronisation (comme TSENA-1) : état, nombre de modifications en attente ; un clic synchronise. */
function SyncPill() {
  const raw = useSyncStatus();
  const online = useOnline();
  // Sans Internet, on l'indique toujours, même si l'appareil n'est pas encore relié au cloud.
  const s = !online && raw.state !== 'offline' ? { ...raw, state: 'offline' as const } : raw;
  const text = { ok: 'Synchronisé', syncing: 'Synchro…', offline: 'Hors ligne', error: 'Erreur synchro', off: 'Sur cet appareil' }[s.state];
  const title = s.error || (s.state === 'off' ? 'Appareil pas encore relié au cloud : les données restent sur cet appareil. Cliquez pour le relier.'
    : s.state === 'offline' && raw.state === 'off' ? 'Hors connexion : tout reste enregistré sur cet appareil.' : s.pending ? `${s.pending} modification(s) en attente d’envoi` : s.state === 'offline' ? 'Hors connexion : tout reste enregistré sur l’appareil et partira au retour d’Internet.' : text);
  return (
    <button type="button" className={`sync sync-${s.state}`} data-testid="sync-pill" title={title} aria-label={`Synchronisation : ${text}${s.pending ? `, ${s.pending} en attente` : ''}`}
      onClick={() => { if (raw.state === 'off') { navigate('/parametres/cloud'); } else void syncNow(); }}>
      <span className="sync-dot" /><span className="sync-label">{text}</span>{s.pending > 0 && s.state !== 'ok' && s.state !== 'off' ? <span className="sync-count">{s.pending}</span> : null}
    </button>
  );
}

function NavCount() { const n = useNotifCount(); return n ? <span className="nav-count">{n}</span> : null; }

/** Nom long : police un peu plus petite (et retour à la ligne si besoin) pour l’afficher toujours en entier. */
const brandNameClass = (n: string) => "brand-name" + (n.length > 24 ? " n-lg" : n.length > 15 ? " n-md" : "");

function BrandMark() {
  const c = useCompany();
  return <span className="brand-logo">{c.logo ? <img src={c.logo} alt="" /> : <Icon name="plate" />}</span>;
}

/** Flèche « Retour » vers l'écran d'où l'on vient, quand on y est arrivé par un lien (pas par le menu). */
function BackBar({ items }: { items: NavItem[] }) {
  const back = useBackTarget();
  if (!back) return null;
  const it = matchOf(items, back);
  return <div className="back-bar"><button type="button" className="btn btn-ghost btn-sm" onClick={() => history.back()}><Icon name="chevronLeft" /> Retour : {it?.label ?? 'l’écran précédent'}</button></div>;
}

/** Après une mise à jour : « Logiciel mis à jour » avec la version et les nouveautés (une fois par version). */
function UpdatedBanner() {
  const seen = useMeta<string | null>('seenVersion', null);
  const [first] = useState(() => getMeta<string | null>('seenVersion', null) ?? (all('audit').length > 3 ? '1.2.6' : null));
  useEffect(() => { if (!seen && !first) void setMeta('seenVersion', __APP_VERSION__); }, [seen, first]);
  if (!first || seen === __APP_VERSION__ || !newer(__APP_VERSION__, seen ?? first)) return null;
  const news = newsSince(seen ?? first, __APP_VERSION__);
  return (
    <div className="notice notice-ok updated-banner" role="status" data-testid="updated-banner">
      <Icon name="check" />
      <div className="updated-body">
        <strong>Logiciel mis à jour — version {__APP_VERSION__}</strong>
        {news.length > 0 && <ul className="small">{news.slice(0, 8).map((n) => <li key={n}>{n}</li>)}</ul>}
        <span className="small muted">Vos données n’ont pas changé.</span>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void setMeta('seenVersion', __APP_VERSION__); }}>Compris</button>
    </div>
  );
}

/** Bandeau sur le poste d'impression quand l'imprimante doit être reconnectée d'un clic. */
function StationBanner() {
  const r = useStationReconnect();
  const [busy, setBusy] = useState(false);
  if (!r.need) return null;
  return (
    <div className="notice notice-warn station-banner" data-testid="station-banner">
      <Icon name="printer" /><span><b>Imprimante du poste à reconnecter.</b> {r.pending ? `${r.pending} ticket(s) en attente.` : ''}</span>
      <button className="btn btn-primary btn-sm" disabled={busy} onClick={async () => { setBusy(true); try { await r.reconnect(); toast('Imprimante reconnectée'); } catch (e: any) { toast(e?.message ?? String(e), 'error'); } finally { setBusy(false); } }}>Reconnecter l’imprimante</button>
    </div>
  );
}

/** Écran réservé (menu masqué) atteint en tapant son adresse : on le dit clairement, sans rien afficher. */
function AccessDenied({ label }: { label: string }) {
  return (
    <div className="page" data-testid="access-denied">
      <header className="page-head"><h1>Accès réservé</h1></header>
      <div className="notice notice-warn" role="alert"><Icon name="lock" /><span>L’écran « {label} » n’est pas ouvert à votre rôle (ex. Versements, Rapports et Paramètres sont réservés à l’Administrateur et au Super Administrateur). Si vous en avez besoin, demandez à l’Administrateur de modifier vos droits dans Utilisateurs › Rôles.</span></div>
      <div><a className="btn btn-primary" href="#/">Retour à l’accueil</a></div>
    </div>
  );
}

function Shell({ user, onRecoveryCode }: { user: User; onRecoveryCode: (code: string) => void }) {
  const route = useRoute();
  const c = useCompany();
  useTable('roles');
  const [open, setOpen] = useState(false);
  // Poste d'impression partagé (comme TSENA-1) : imprime les tickets des autres appareils ; prévient l'expéditeur.
  usePrintStationWorker();
  useSentJobsWatcher((t, k) => toast(t, k));
  const items = NAV.filter((n) => n.show(user));
  // Adresse tapée à la main vers un écran réservé : page « Accès réservé » (pas de retour silencieux à l'accueil).
  const known = matchOf(NAV, route);
  const denied = !!known && !known.show(user);
  const current = (denied ? undefined : matchOf(items, route)) ?? items[0];
  // Ancienne adresse des sauvegardes (avant 1.3.3) : elles sont maintenant dans Paramètres, comme TSENA-1.
  useEffect(() => { if (route === '/sauvegardes' || route.startsWith('/sauvegardes?')) location.replace('#/parametres/sauvegarde'); }, [route]);
  useEffect(() => { setOpen(false); restoreScroll(route); }, [route]);
  // Menu ouvert sur téléphone : la page derrière ne défile plus.
  useEffect(() => { document.body.classList.toggle('nav-lock', open); return () => document.body.classList.remove('nav-lock'); }, [open]);
  const groups = [...new Set(items.map((i) => i.group))].filter((g) => g !== 'hidden');
  const mobileItems = items.filter((i) => i.mobile).slice(0, 4);
  let page;
  if (denied) page = <AccessDenied label={known!.label} />;
  else switch (current.path) {
    case '/credits': page = <CreditsPage />; break;
    case '/notifications': page = <NotificationsPage />; break;
    case '/parametres': page = <SettingsPage />; break;
    case '/utilisateurs': page = <UsersPage />; break;
    case '/menus': page = <MenusPage />; break;
    case '/caisse': page = <PosPage />; break;
    case '/ventes': page = <SalesPage />; break;
    case '/depenses': page = <ExpensesPage />; break;
    case '/caisse-du-jour': page = <DayCashPage />; break;
    case '/versements': page = <PayoutsPage />; break;
    case '/rapports': page = <ReportsPage />; break;
    case '/menu-du-jour': page = <DayMenuPage />; break;
    case '/journal': page = <JournalPage />; break;
    case '/compte': page = <AccountPage onRecoveryCode={onRecoveryCode} />; break;
    default: page = <HomePage />;
  }
  return (
    <div className={`shell ${open ? 'nav-open' : ''}`}>
      <aside className="sidebar" aria-label="Menu principal">
        <a href="#/" className="brand" onClick={markMenuNav}><BrandMark /><span className={brandNameClass(c.name)} title={c.name} style={{ whiteSpace: "normal", overflow: "visible", textOverflow: "clip", overflowWrap: "anywhere" }}>{c.name}</span></a>
        <nav className="nav">
          {groups.map((g) => (
            <div key={g || 'main'} className="nav">
              {g && <div className="nav-group">{g}</div>}
              {items.filter((i) => i.group === g).map((i) => (
                <a key={i.path} href={'#' + i.path} onClick={markMenuNav} aria-current={!denied && current.path === i.path ? 'page' : undefined}>
                  <Icon name={i.icon} />{i.label}{i.path === '/notifications' && <NavCount />}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="sidebar-tools"><SyncPill /><NotifBell /></div>
          <a className="me" href="#/compte" onClick={markMenuNav} aria-current={current.path === '/compte' ? 'page' : undefined}>
            <span className="avatar">{user.fullName.charAt(0).toUpperCase()}</span>
            <span className="me-text"><span className="me-name">{user.fullName}</span><span className="me-role">{roleOf(user)?.name}</span></span>
          </a>
          <button type="button" className="btn btn-quiet" onClick={() => logout()}><Icon name="logout" /> Se déconnecter</button>
          <span className="version-line small"><a href="#/parametres/systeme" title="Version installée sur cet appareil">RESTO-1 · version {__APP_VERSION__}</a> · <a href="#/credits">Crédits photos</a></span>
        </div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <div className="main">
        <header className="topbar">
          <button type="button" className="icon-btn" aria-label="Ouvrir le menu" onClick={() => setOpen(true)}><Icon name="menu" /></button>
          <a href="#/" className="brand" onClick={markMenuNav}><BrandMark /><span className={brandNameClass(c.name)} title={c.name} style={{ whiteSpace: "normal", overflow: "visible", textOverflow: "clip", overflowWrap: "anywhere" }}>{c.name}</span></a>
          <NotifBell />
          <SyncPill />
        </header>
        <main>
          <InstallBanner />
          <StationBanner />
          <UpdatedBanner />
          <NotifBar />
          <BackBar items={items} />
          {page}
        </main>
      </div>
      <nav className="bottomnav" aria-label="Raccourcis">
        {mobileItems.map((n) => <a key={n.path} href={'#' + n.path} onClick={markMenuNav} className={n === current ? 'on' : ''} aria-current={n === current ? 'page' : undefined}><Icon name={n.icon} size={22} /><span>{n.short ?? n.label}</span></a>)}
        <button type="button" onClick={() => setOpen(true)}><Icon name="menu" size={22} /><span>Menu</span></button>
      </nav>
    </div>
  );
}
