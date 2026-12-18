// Point d'entrée : ouvre la base locale, prépare les rôles, affiche l'application.
import './polyfills';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { getMeta, newId, openDb, setMeta } from './lib/db';
import { seedRoles } from './lib/auth';
import { initPwa, persistStorage } from './lib/install';
import { App } from './App';

declare global {
  const __APP_VERSION__: string;
  const __BUILD_DATE__: string;
  const __PHOTOS__: string[];
}

const root = createRoot(document.getElementById('root')!);

function guessDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Téléphone Android' : 'Tablette Android';
  if (/Windows/.test(ua)) return 'Ordinateur Windows';
  if (/Mac/.test(ua)) return 'Mac';
  return 'Appareil';
}

const stage = (s: string) => { (window as any).__resto1Stage = s; };
async function boot() {
  try {
    stage('ouverture des données de l’appareil');
    await openDb();
    if (!getMeta('deviceId')) {
      await setMeta('deviceId', newId());
      await setMeta('deviceName', guessDeviceName());
    }
    stage('préparation');
    // 1.8.6 : copie de sécurité des données sur l'appareil avant la mise à jour (une fois par version).
    await (await import('./lib/backup')).preUpdateCopy(__APP_VERSION__).catch(() => {});
    await seedRoles();
    await (await import('./lib/userMerge')).mergeDuplicateUsers().catch(() => {});
    await (await import('./lib/expenses')).seedCategories();
    // 1.6.3 : encaissements tardifs rattachés au jour de la commande (note au journal, rien n'est supprimé).
    void import('./lib/sales').then((m) => m.noteLatePayments()).catch(() => {}); // en arrière-plan : n'allonge pas l'ouverture
    // Retour par le lien « mot de passe oublié » envoyé à l'e-mail du compte cloud.
    await (await import('./lib/emailReset')).consumeEmailLink().catch(() => {});
    persistStorage();
    initPwa();
    (await import('./lib/sync')).startSync();
    (await import('./lib/backup')).startAutoBackups();
    if (location.hostname === 'localhost') {
      const db = await import('./lib/db');
      const cr = await import('./lib/crypto');
      const sl = await import('./lib/sales');
      // Outils réservés aux tests automatiques (uniquement sur l'ordinateur de développement).
      (window as any).__resto1 = { save: db.save, get: db.get, all: db.all, getMeta: db.getMeta, setMeta: db.setMeta, outboxCount: db.outboxCount, hashSecret: cr.hashSecret, markPaid: sl.markPaid };
    }
    stage('affichage');
    root.render(<App />);
  } catch (e: any) {
    root.render(
      <div className="auth-page">
        <div className="auth-card stack">
          <h1>Impossible d'ouvrir les données</h1>
          <p>{e?.message || String(e)}</p>
          <p className="muted">Si vous êtes en navigation privée, ouvrez RESTO-1 dans une fenêtre normale.</p>
          <button className="btn btn-primary" onClick={() => location.reload()}>Réessayer</button>
        </div>
      </div>
    );
  }
}
boot();
