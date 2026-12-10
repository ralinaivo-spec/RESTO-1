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
  const [help, setHelp] = useState(false);
  const start = async () => { if (st.canPrompt) { if (!(await promptInstall())) setHelp(false); } else setHelp(true); };
  return { st, start, help: help ? <InstallHelp onClose={() => setHelp(false)} /> : null };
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
          <b>Installer RESTO-1 sur cet appareil</b>
          <span>Une icône sur le bureau ou l’écran d’accueil, et l’application marche même sans Internet.</span>
        </div>
        <div className="ib-actions">
          <button className="btn btn-primary" onClick={start}><Icon name="download" /> {st.canPrompt ? 'Installer' : 'Comment installer'}</button>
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
  return <><button type="button" className={className} data-testid="install-button" onClick={start}><Icon name="download" /> Installer l’application</button>{help}</>;
}

const Url = () => <span className="ios-url">ralinaivo-spec.github.io/RESTO-1</span>;
const Step = ({ n, shot, children }: { n: number; shot: ReactNode; children: ReactNode }) => (
  <li>{shot}<div><b>{n}.</b> {children}</div></li>
);

function HelpSteps({ kind }: { kind: InstallHelpKind }) {
  if (kind === 'ios') return (
    <ol className="ios-steps">
      <Step n={1} shot={<div className="ios-shot ios-bar"><Url /><span className="ios-btn on"><Icon name="share" size={22} /></span></div>}>
        Dans <b>Safari</b>, touchez le bouton <b>Partager</b> <Icon name="share" size={16} /> (en bas de l’écran sur iPhone, en haut à droite sur iPad).</Step>
      <Step n={2} shot={<div className="ios-shot ios-menu"><span>Copier</span><span className="on"><Icon name="addbox" size={20} /> Sur l’écran d’accueil</span><span>Ajouter aux favoris</span></div>}>
        Faites défiler et touchez <b>Sur l’écran d’accueil</b> <Icon name="addbox" size={16} />.</Step>
      <Step n={3} shot={<div className="ios-shot ios-add"><img src="./icons/icon-192.png" alt="" /><span>RESTO-1</span><span className="ios-ok">Ajouter</span></div>}>
        Touchez <b>Ajouter</b> en haut à droite. L’icône RESTO-1 apparaît sur l’écran d’accueil : ouvrez toujours l’application depuis cette icône.</Step>
    </ol>
  );
  if (kind === 'ios-other') return <p>Sur iPhone et iPad, l’installation se fait depuis <b>Safari</b> : ouvrez ce lien dans Safari, puis touchez <b>Partager</b> <Icon name="share" size={16} /> → <b>Sur l’écran d’accueil</b> → <b>Ajouter</b>.</p>;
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

export function InstallHelp({ onClose, kind = installHelpKind() }: { onClose: () => void; kind?: InstallHelpKind }) {
  const title = kind === 'ios' || kind === 'ios-other' ? 'Installer sur iPhone ou iPad' : kind === 'android' ? 'Installer sur Android' : 'Installer sur cet ordinateur';
  return (
    <Sheet title={title} onClose={onClose}>
      <div data-testid="install-help" data-kind={kind}><HelpSteps kind={kind} /></div>
      <div className="row-end"><button className="btn btn-primary" onClick={onClose}>J’ai compris</button></div>
    </Sheet>
  );
}
