// Mot de passe oublié par e-mail (repris de TSENA-1) : le cloud (Supabase) envoie un lien de connexion à l'adresse
// du compte cloud du restaurant. En revenant par ce lien, on vérifie que c'est bien ce compte, puis la personne
// choisit un nouveau mot de passe sur l'appareil où elle a fait la demande.
import { audit, findUser } from './auth';
import { getMeta, setMeta } from './db';
import { getCloud } from './sync';

export const maskEmail = (e: string) => e.replace(/^(.)(.*)(.@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(6, b.length)) + c);
export const appUrl = () => location.origin + location.pathname;

export async function sendResetLink(username: string) {
  const cfg = getCloud();
  if (!cfg) throw new Error('Cet appareil n’est pas relié au cloud : demandez à un administrateur de réinitialiser votre mot de passe (ou utilisez le code de récupération).');
  if (!navigator.onLine) throw new Error('Pas de connexion Internet : réessayez quand Internet revient.');
  const u = findUser(username);
  if (!u || !u.active) throw new Error('Nom d’utilisateur inconnu ou compte désactivé.');
  const res = await fetch(`${cfg.url}/auth/v1/otp?redirect_to=${encodeURIComponent(appUrl())}`, {
    method: 'POST', headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: cfg.email, create_user: false }),
  });
  if (res.status === 429) throw new Error('Trop de demandes d’e-mail : attendez une heure puis réessayez (limite du cloud).');
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.msg || j.error_description || `Envoi impossible (erreur ${res.status}).`); }
  await setMeta('pendingReset', { userId: u.id, at: Date.now() });
  await audit('password.reset.request', `Lien de réinitialisation envoyé à ${maskEmail(cfg.email)} pour ${u.fullName} (${u.username})`, 'medium');
  return maskEmail(cfg.email);
}

/** Au démarrage : si l'adresse contient #access_token=… (retour du lien de l'e-mail), on vérifie et on autorise. */
export async function consumeEmailLink(): Promise<void> {
  const h = location.hash;
  if (!/access_token=|error_description=/.test(h)) return;
  const params = new URLSearchParams(h.replace(/^#\/?/, ''));
  history.replaceState(null, '', location.pathname + location.search + '#/');
  if (params.get('error') || params.get('error_description')) {
    const expired = /expired|invalid/i.test(params.get('error_code') || params.get('error_description') || '');
    await setMeta('resetError', expired ? 'Le lien a expiré ou a déjà servi. Demandez un nouveau lien.' : (params.get('error_description') || 'Lien refusé.'));
    return;
  }
  const cfg = getCloud();
  const pending = getMeta<{ userId: string; at: number } | null>('pendingReset', null);
  if (!cfg || !pending || Date.now() - pending.at > 3600_000) {
    await setMeta('resetError', 'Ouvrez le lien sur l’appareil où vous avez demandé la réinitialisation, moins d’une heure après la demande.');
    return;
  }
  try {
    const token = params.get('access_token')!;
    const res = await fetch(`${cfg.url}/auth/v1/user`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` } });
    const u = await res.json();
    if (!res.ok || String(u.email).toLowerCase() !== cfg.email.toLowerCase()) throw new Error('Ce lien ne vient pas du compte cloud de ce restaurant.');
    await setMeta('resetGranted', { userId: pending.userId, at: Date.now() });
    await setMeta('pendingReset', null);
    await setMeta('resetError', null);
  } catch (e: any) {
    await setMeta('resetError', e?.message ?? 'Vérification impossible.');
  }
}
