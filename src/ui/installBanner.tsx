// Installation de RESTO-1 sur l'appareil, aussi simple que les navigateurs le permettent :
// - bannière à l'ouverture (« Plus tard » la cache 1 jour seulement) ;
// - bouton permanent « Installer l'application » (écran de connexion, Paramètres) tant que l'application n'est pas installée ;
// - un clic ouvre la fenêtre d'installation du navigateur quand il l'a proposée, sinon une aide illustrée adaptée à l'appareil.
import { useState, type ReactNode } from 'react';
import { installHelpKind, promptInstall, useInstallState, type InstallHelpKind } from '../lib/install';
import { Icon } from './icons';
import { Sheet } from './kit';

const SKIP = 'installSkip';
const DAY = 24 * 3600 * 1000;
const skipped = () => { const t = Number(localStorage.getItem(SKIP) || 0); return t > 1 && Date.now() - t < DAY; };

/** Installe directement si le navigateur le permet, sinon affiche l'aide ; renvoie l'aide à afficher. */
function useInstall() {
  const st = useInstallState();
  const [help, setHelp] = useState<'how' | 'where' | null>(null);
  const start = async () => {
    if (st.canPrompt) { if (await promptInstall()) setHelp('where'); }
    else setHelp(st.installedApp ? 'where' : 'how');
  };
  return { st, start, help: help ? <InstallHelp where={help === 'where'} onClose={() => setHelp(null)} /> : null };
}

export function InstallBanner() {
  const { st, start, help } = useInstall();
  const [skip, setSkip] = useState(skipped);
  if (st.installed || st.update || skip) return help;
  const later = () => { localStorage.setItem(SKIP, String(Date.now())); setSkip(true); };
  return (
    <>
      <div className="install-banner" role="region" aria-label="Installer RESTO-1" data-testid="install-banner">
        <img src="./icons/icon-192.png" alt="" className="ib-icon" />
        <div className="ib-text">
          {st.installedApp && !st.canPrompt ? <>
            <b>RESTO-1 est installé sur cet appareil</b>
            <span>Ouvrez-le plutôt depuis son icône : il s’ouvre dans sa propre fenêtre, même sans Internet.</span>
          </> : <>
            <b>Installer RESTO-1 sur cet appareil</b>
            <span>Une icône sur le bureau ou l’écran d’accueil, et l’application marche même sans Internet.</span>
          </>}
        </div>
        <div className="ib-actions">
          <button className="btn btn-primary" onClick={start}><Icon name="download" /> {st.canPrompt ? 'Installer' : st.installedApp ? 'Où est l’icône ?' : 'Comment installer'}</button>
          <button className="btn btn-ghost btn-sm" onClick={later}>Plus tard</button>
        </div>
      </div>
      {help}
    </>
  );
}

/** Bouton permanent, visible tant que RESTO-1 n'est pas installé sur l'appareil. */
export function InstallButton({ className = 'btn btn-ghost' }: { className?: string }) {
  const { st, start, help } = useInstall();
  if (st.installed) return null;
  return <><button type="button" className={className} data-testid="install-button" onClick={start}><Icon name="download" /> {st.installedApp && !st.canPrompt ? 'Où est l’icône de l’application ?' : 'Installer l’application'}</button>{help}</>;
}

const Url = () => <span className="ios-url">ralinaivo-spec.github.io/RESTO-1</span>;
const Step = ({ n, shot, children }: { n: number; shot: ReactNode; children: ReactNode }) => (
  <li>{shot}<div><b>{n}.</b> {children}</div></li>
);

/** Barre d'adresse de Safari : en haut sur iPad (bouton Partager à droite), en bas sur iPhone. */
const IPadBar = () => (
  <div className="ios-shot ios-bar ipad-bar"><span className="ios-btn small">‹</span><span className="ios-btn small">›</span><Url /><span className="ios-btn on" title="Partager"><Icon name="share" size={22} /></span><span className="ios-btn small">+</span></div>
);
/** Conseils communs iPhone / iPad : ce qui empêche l'ajout à l'écran d'accueil. */
const AppleTips = () => (
  <ul className="small ios-tips" data-testid="ios-tips">
    <li>La <b>navigation privée</b> empêche l’ajout : ouvrez un onglet normal.</li>
    <li>Un <b>Temps d’écran</b> avec des restrictions (Réglages › Temps d’écran › Restrictions de contenu) peut bloquer l’ajout : vérifiez-le ou demandez à la personne qui gère l’iPad.</li>
    <li>Lien ouvert depuis <b>WhatsApp</b>, Messenger ou un e-mail ? Touchez d’abord <b>Ouvrir dans Safari</b> (icône boussole, ou menu ⋯) : la petite fenêtre de ces applications ne propose pas « Sur l’écran d’accueil ».</li>
    <li>Depuis <b>iPadOS / iOS 16.4</b>, <b>Chrome</b> et <b>Edge</b> le permettent aussi, avec leur propre bouton <b>Partager</b> <Icon name="share" size={14} /> (dans la barre d’adresse).</li>
  </ul>
);
/** Après l'ajout sur iPhone / iPad : plein écran, connexion, hors ligne, données séparées de Safari. */
export const AppleAfter = () => (
  <div className="where-icon ios-after" data-testid="ios-after">
    <b>Après l’ajout</b>
    <ul className="small">
      <li>Ouvrez toujours RESTO-1 depuis son <b>icône</b> : il s’affiche en plein écran, sans la barre de Safari.</li>
      <li>L’application ajoutée a <b>ses propres données</b>, séparées de celles de Safari. La première fois, touchez <b>Relier cet appareil au cloud</b> pour retrouver les comptes et les données du restaurant, puis connectez-vous. Ensuite, la connexion reste sur l’iPad.</li>
      <li>Elle <b>fonctionne hors connexion</b> (après une première ouverture avec Internet) ; les ventes partent au cloud au retour du réseau.</li>
      <li>RESTO-1 demande à l’appareil de <b>garder ses données</b> (stockage persistant). Safari peut effacer les données d’un site non ouvert depuis 7 jours, pas celles d’une application de l’écran d’accueil.</li>
    </ul>
  </div>
);

export function HelpSteps({ kind }: { kind: InstallHelpKind }) {
  if (kind === 'ipad') return (
    <>
      <ol className="ios-steps" data-device="ipad">
        <Step n={1} shot={<IPadBar />}>
          Dans <b>Safari</b>, touchez le bouton <b>Partager</b> <Icon name="share" size={16} /> (carré avec une flèche vers le haut), <b>en haut à droite</b>, à côté de la barre d’adresse. Pas de bouton visible ? Touchez <b>⋯</b> près de l’adresse, puis <b>Partager</b>.</Step>
        <Step n={2} shot={<div className="ios-shot ios-menu"><span>Copier</span><span>Ajouter aux favoris</span><span className="on"><Icon name="addbox" size={20} /> Sur l’écran d’accueil</span></div>}>
          Dans la liste qui s’ouvre, faites défiler et touchez <b>Sur l’écran d’accueil</b> <Icon name="addbox" size={16} />.</Step>
        <Step n={3} shot={<div className="ios-shot ios-add"><img src="./icons/apple-touch-icon-180.png" alt="" /><span>RESTO-1</span><span className="ios-ok">Ajouter</span></div>}>
          Laissez le nom <b>RESTO-1</b>. Sur iPadOS 17 et plus, laissez <b>activée</b> l’option <b>« Ouvrir en tant qu’app web »</b>. Touchez <b>Ajouter</b> en haut à droite.</Step>
        <Step n={4} shot={<div className="ios-shot ios-home"><span className="ios-dots">● ● <b>●</b></span><img src="./icons/apple-touch-icon-180.png" alt="" /><span>RESTO-1</span></div>}>
          Safari ne montre rien de spécial : l’icône est placée sur la <b>dernière page</b> de l’écran d’accueil. Balayez vers la gauche <b>jusqu’au bout</b> ; sinon, balayez vers le bas au milieu de l’écran et tapez <b>« RESTO »</b>.</Step>
      </ol>
      <AppleTips />
      <AppleAfter />
    </>
  );
  if (kind === 'ios') return (
    <>
      <ol className="ios-steps" data-device="iphone">
        <Step n={1} shot={<div className="ios-shot ios-bar"><Url /><span className="ios-btn on"><Icon name="share" size={22} /></span></div>}>
          Dans <b>Safari</b>, touchez le bouton <b>Partager</b> <Icon name="share" size={16} /> (en bas de l’écran sur iPhone ; sinon touchez <b>⋯</b> puis <b>Partager</b>).</Step>
        <Step n={2} shot={<div className="ios-shot ios-menu"><span>Copier</span><span className="on"><Icon name="addbox" size={20} /> Sur l’écran d’accueil</span><span>Ajouter aux favoris</span></div>}>
          Faites défiler et touchez <b>Sur l’écran d’accueil</b> <Icon name="addbox" size={16} />.</Step>
        <Step n={3} shot={<div className="ios-shot ios-add"><img src="./icons/apple-touch-icon-180.png" alt="" /><span>RESTO-1</span><span className="ios-ok">Ajouter</span></div>}>
          Touchez <b>Ajouter</b> en haut à droite. L’icône RESTO-1 apparaît sur l’écran d’accueil : ouvrez toujours l’application depuis cette icône.</Step>
      </ol>
      <AppleTips />
      <AppleAfter />
    </>
  );
  if (kind === 'ios-other') return (
    <>
      <p data-testid="ios-other">Dans <b>Chrome</b> ou <b>Edge</b> (iPadOS / iOS 16.4 ou plus récent) : touchez le bouton <b>Partager</b> <Icon name="share" size={16} /> dans la barre d’adresse → <b>Sur l’écran d’accueil</b> → <b>Ajouter</b>. Avec un autre navigateur, ou si l’option n’apparaît pas, ouvrez ce lien dans <b>Safari</b> et faites pareil.</p>
      <AppleTips />
      <AppleAfter />
    </>
  );
  if (kind === 'android') return (
    <ol className="ios-steps">
      <Step n={1} shot={<div className="ios-shot ios-bar"><Url /><span className="ios-btn on"><Icon name="more" size={22} /></span></div>}>
        Dans <b>Chrome</b>, touchez le menu <b>⋮</b> en haut à droite.</Step>
      <Step n={2} shot={<div className="ios-shot ios-menu"><span>Partager…</span><span className="on"><Icon name="addbox" size={20} /> Ajouter à l’écran d’accueil</span><span>Paramètres</span></div>}>
        Touchez <b>Ajouter à l’écran d’accueil</b> (ou <b>Installer l’application</b>).</Step>
      <Step n={3} shot={<div className="ios-shot ios-add"><img src="./icons/icon-192.png" alt="" /><span>RESTO-1</span><span className="ios-ok">Installer</span></div>}>
        Touchez <b>Installer</b>. L’icône RESTO-1 apparaît sur l’écran d’accueil.</Step>
    </ol>
  );
  if (kind === 'mac-safari') return (
    <ol className="ios-steps">
      <Step n={1} shot={<div className="ios-shot ios-menu"><span>Fichier</span><span className="on"><Icon name="addbox" size={20} /> Ajouter au Dock…</span></div>}>
        Dans <b>Safari</b>, menu <b>Fichier</b> → <b>Ajouter au Dock…</b> (ou bouton <b>Partager</b> → <b>Ajouter au Dock</b>).</Step>
      <Step n={2} shot={<div className="ios-shot ios-add"><img src="./icons/icon-192.png" alt="" /><span>RESTO-1</span><span className="ios-ok">Ajouter</span></div>}>
        Cliquez <b>Ajouter</b> : RESTO-1 apparaît dans le Dock et dans Applications. Avec Chrome, l’installation se fait comme sur un PC.</Step>
    </ol>
  );
  if (kind === 'firefox') return <p>Firefox ne sait pas installer d’application. Ouvrez ce lien dans <b>Google Chrome</b> ou <b>Microsoft Edge</b>, puis cliquez <b>Installer l’application</b>.</p>;
  return (
    <ol className="ios-steps">
      <Step n={1} shot={<div className="ios-shot ios-bar"><Url /><span className="ios-btn on" title="Installer"><Icon name="install" size={22} /></span><span className="ios-btn"><Icon name="more" size={22} /></span></div>}>
        Dans <b>Chrome</b> ou <b>Edge</b>, cliquez l’icône d’installation <Icon name="install" size={16} /> tout à droite de la barre d’adresse.</Step>
      <Step n={2} shot={<div className="ios-shot ios-menu"><span>Caster, enregistrer et partager ›</span><span className="on"><Icon name="install" size={20} /> Installer la page en tant qu’application…</span></div>}>
        Pas d’icône ? Menu <b>⋮</b> → <b>Caster, enregistrer et partager</b> → <b>Installer la page en tant qu’application…</b> (Edge : <b>⋯</b> → <b>Applications</b> → <b>Installer ce site en tant qu’application</b>).</Step>
      <Step n={3} shot={<div className="ios-shot ios-add"><img src="./icons/icon-192.png" alt="" /><span>RESTO-1</span><span className="ios-ok">Installer</span></div>}>
        Cliquez <b>Installer</b> : RESTO-1 s’ouvre dans sa propre fenêtre, avec une icône sur le bureau (Windows) ou dans Applications et le Launchpad (Mac).</Step>
    </ol>
  );
}

/** Où se trouve l'icône une fois RESTO-1 installé. */
function WhereIcon({ kind }: { kind: InstallHelpKind }) {
  const ua = navigator.userAgent;
  const win = /Windows/.test(ua), mac = /Macintosh/.test(ua) && kind !== 'ios' && kind !== 'ipad' && kind !== 'ios-other';
  return (
    <div className="where-icon" data-testid="install-where">
      <b>Après l’installation, où est l’icône ?</b>
      {kind === 'ios' || kind === 'ipad' || kind === 'ios-other' ? <p>Sur la <b>dernière page</b> de l’<b>écran d’accueil</b> : balayez vers la gauche jusqu’au bout. Sinon : balayez vers le bas au milieu de l’écran et tapez « RESTO ».</p>
        : kind === 'android' ? <p>Sur l’<b>écran d’accueil</b> ; sinon dans la <b>liste des applications</b> (glissez vers le haut depuis le bas de l’écran) : touchez longuement l’icône RESTO-1 puis faites-la glisser sur l’écran d’accueil. Un message « Application installée » s’affiche en bas de l’écran quand c’est fini (parfois après 1 minute).</p>
        : mac ? <p>Dans le <b>Launchpad</b> et dans le Finder → <b>Applications</b> → <b>Applications Chrome</b>. Pour l’avoir sous la main : ouvrez RESTO-1, puis clic droit sur son icône dans le <b>Dock</b> → Options → <b>Garder dans le Dock</b>. Sur Mac, Chrome ne met pas d’icône sur le bureau.</p>
        : win ? <p>Sur le <b>bureau</b> et dans le menu <b>Démarrer</b> (tapez « RESTO-1 »). Si l’icône n’est pas sur le bureau : menu Démarrer → clic droit sur RESTO-1 → <b>Épingler à la barre des tâches</b>, ou ouvrez <b>chrome://apps</b>, clic droit sur RESTO-1 → <b>Créer des raccourcis…</b> → cochez <b>Bureau</b>.</p>
        : <p>Dans le menu des applications de l’ordinateur (tapez « RESTO-1 »), ou à l’adresse <b>chrome://apps</b>.</p>}
    </div>
  );
}

export function InstallHelp({ onClose, where = false, kind = installHelpKind() }: { onClose: () => void; where?: boolean; kind?: InstallHelpKind }) {
  const title = where ? 'RESTO-1 est installé' : kind === 'ipad' ? 'Installer sur iPad' : kind === 'ios' ? 'Installer sur iPhone' : kind === 'ios-other' ? 'Installer sur iPhone ou iPad' : kind === 'android' ? 'Installer sur Android' : 'Installer sur cet ordinateur';
  return (
    <Sheet title={title} onClose={onClose}>
      <div data-testid="install-help" data-kind={kind}>{!where && <HelpSteps kind={kind} />}<WhereIcon kind={kind} /></div>
      <div className="row-end"><button className="btn btn-primary" onClick={onClose}>J’ai compris</button></div>
    </Sheet>
  );
}

/**
 * Page d'installation plein écran (comme TSENA-1) : à l'ouverture du lien dans le navigateur, avant la connexion,
 * tant que RESTO-1 n'est pas installé. « Continuer dans le navigateur » la cache 1 jour (TSENA-1 : pour toujours).
 * Pas affichée en développement (localhost), sauf avec ?install dans l'adresse.
 */
export function wantsInstallScreen() {
  if (/[?&]install\b/.test(location.search)) return true;
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return false;
  try { if (localStorage.getItem('resto1Installed') === '1') return false; } catch { /* */ }
  return !skipped() && !(window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true);
}

/** Contenu de la page d'installation, placé dans le panneau crème des écrans d'entrée (même composition que la connexion). */
export function InstallPanel({ onSkip }: { onSkip: () => void }) {
  const st = useInstallState();
  const kind = installHelpKind();
  const [done, setDone] = useState(false);
  // « Continuer dans le navigateur » : comme « Plus tard », la page revient au bout d'1 jour.
  const skip = () => { localStorage.setItem(SKIP, String(Date.now())); onSkip(); };
  return (
    <div className="auth-card login-card stack install-panel" data-testid="install-screen" data-kind={kind}>
      <h2>Installer RESTO-1</h2>
      <p className="muted">Menu du jour, caisse, dépenses, versements et rapports, même sans connexion.</p>
      {done || (st.installedApp && !st.canPrompt) ? (
        <div className="stack-s">
          <div className="notice notice-ok"><Icon name="check" /><span>{done ? 'Installation lancée : ouvrez désormais RESTO-1 depuis son icône.' : 'RESTO-1 est déjà installé sur cet appareil : ouvrez-le depuis son icône.'}</span></div>
          <WhereIcon kind={kind} />
        </div>
      ) : st.canPrompt ? (
        <button className="btn btn-primary btn-lg" data-testid="install-now" onClick={async () => { if (await promptInstall()) setDone(true); }}><Icon name="download" /> Installer RESTO-1</button>
      ) : (
        <div data-testid="install-steps"><HelpSteps kind={kind} /></div>
      )}
      <p className="small muted">Une fois installée, l’application s’ouvre depuis son icône, dans sa propre fenêtre, et fonctionne hors connexion. Vos données restent sur l’appareil.</p>
      <button type="button" className="link-btn" onClick={skip}>Continuer dans le navigateur</button>
    </div>
  );
}
