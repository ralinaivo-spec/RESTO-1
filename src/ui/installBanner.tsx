// Proposition d'installation dès l'ouverture : un clic sur Chrome/Edge (Android, Windows, macOS),
// fenêtre illustrée « Partager → Sur l'écran d'accueil » sur iPhone/iPad (Safari). Jamais une fois installé.
import { useState } from 'react';
import { isIosSafari, promptInstall, useInstallState } from '../lib/install';
import { Icon } from './icons';
import { Sheet } from './kit';

const LATER = 'installLater';

export function InstallBanner() {
  const st = useInstallState();
  const [later, setLater] = useState(() => sessionStorage.getItem(LATER) === '1');
  const [help, setHelp] = useState(false);
  const ios = isIosSafari();
  if (st.installed || st.update || later || (!st.canPrompt && !ios)) return help ? <IosHelp onClose={() => setHelp(false)} /> : null;
  const dismiss = () => { sessionStorage.setItem(LATER, '1'); setLater(true); };
  return (
    <>
      <div className="install-banner" role="region" aria-label="Installer RESTO-1" data-testid="install-banner">
        <img src="./icons/icon-192.png" alt="" className="ib-icon" />
        <div className="ib-text">
          <b>Installer RESTO-1 sur cet appareil</b>
          <span>{ios ? 'Une icône sur l’écran d’accueil, et l’application marche même sans Internet.' : 'Un clic : icône sur le bureau ou l’écran d’accueil, fonctionne même sans Internet.'}</span>
        </div>
        <div className="ib-actions">
          <button className="btn btn-primary" onClick={() => (ios ? setHelp(true) : promptInstall())}><Icon name="download" /> {ios ? 'Comment faire' : 'Installer'}</button>
          <button className="btn btn-ghost btn-sm" onClick={dismiss}>Plus tard</button>
        </div>
      </div>
      {help && <IosHelp onClose={() => setHelp(false)} />}
    </>
  );
}

export function IosHelp({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Installer sur iPhone ou iPad" onClose={onClose}>
      <ol className="ios-steps" data-testid="ios-help">
        <li>
          <div className="ios-shot ios-bar"><span className="ios-url">ralinaivo-spec.github.io</span><span className="ios-btn on"><Icon name="share" size={22} /></span></div>
          <div><b>1.</b> Dans <b>Safari</b>, touchez le bouton <b>Partager</b> <Icon name="share" size={16} /> (en bas de l’écran sur iPhone, en haut à droite sur iPad).</div>
        </li>
        <li>
          <div className="ios-shot ios-menu"><span>Copier</span><span className="on"><Icon name="addbox" size={20} /> Sur l’écran d’accueil</span><span>Ajouter aux favoris</span></div>
          <div><b>2.</b> Faites défiler et touchez <b>Sur l’écran d’accueil</b> <Icon name="addbox" size={16} />.</div>
        </li>
        <li>
          <div className="ios-shot ios-add"><img src="./icons/icon-192.png" alt="" /><span>RESTO-1</span><span className="ios-ok">Ajouter</span></div>
          <div><b>3.</b> Touchez <b>Ajouter</b> en haut à droite. L’icône RESTO-1 apparaît sur l’écran d’accueil : ouvrez toujours l’application depuis cette icône.</div>
        </li>
      </ol>
      <div className="row-end"><button className="btn btn-primary" onClick={onClose}>J’ai compris</button></div>
    </Sheet>
  );
}
