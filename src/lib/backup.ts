// Sauvegardes : fichier téléchargeable vérifié (empreinte), copies quotidiennes sur l'appareil, copies dans le cloud,
// restauration, transfert vers un autre appareil et deux remises à zéro protégées par une confirmation forte.
// Rien n'est jamais effacé sans : 1) le mot de passe de la personne, 2) la phrase de confirmation tapée en entier,
// 3) une sauvegarde automatique juste avant (fichier téléchargé + copie sur l'appareil + copie dans le cloud si relié).
import { all, allWithDeleted, copiesList, copyData, copyPut, dumpAll, getMeta, restoreAll, save, setMeta, TABLES, type BaseRecord, type CopyInfo, type TableName } from './db';
import { audit, can, currentUser, type User } from './auth';
import { decryptText, encryptText, verifySecret } from './crypto';
import { DEFAULT_ROLES, perm } from './permissions';
import { DEFAULT_CATEGORIES } from './expenses';
import { getCloud, syncNow, syncStatus } from './sync';
import { outboxCount } from './db';

export const APP_ID = 'RESTO-1';
export type Data = Record<string, BaseRecord[]>;
export interface BackupFile { app: typeof APP_ID; format: 1; createdAt: string; createdBy: string; company: string; counts: Counts; sha256: string; payload: Data }
export interface Counts { total: number; sales: number; expenses: number; payouts: number; closings: number; menuItems: number; users: number }

/** Tables jamais remises en arrière par une restauration : la trace de ce qui s'est passé. */
const KEEP: TableName[] = ['audit', 'logins', 'syncConflicts', 'printStations', 'printJobs', 'devices'];
/** Remise à zéro des opérations : ce qui est effacé (comptes, menus, catégories et paramètres sont gardés). */
export const OPERATION_TABLES: TableName[] = ['sales', 'expenses', 'closings', 'payouts', 'contributions', 'dayMenus'];

const live = (rows: BaseRecord[] | undefined) => (Array.isArray(rows) ? rows.filter((r) => r && !r.deleted) : []);
export function countsOf(data: Data = dumpAll()): Counts {
  const n = (t: string) => live(data[t]).length;
  return {
    total: Object.keys(data).filter((t) => (TABLES as readonly string[]).includes(t)).reduce((s, t) => s + n(t), 0),
    sales: n('sales'), expenses: n('expenses'), payouts: n('payouts'), closings: n('closings'), menuItems: n('menuItems'), users: n('users'),
  };
}
export const countsText = (c: Counts) =>
  `${c.sales} vente(s), ${c.expenses} dépense(s) ou recette(s), ${c.payouts} versement(s), ${c.closings} journée(s) de caisse, ${c.menuItems} menu(s), ${c.users} compte(s)`;

const companyName = () => (all('settings').find((s) => s.id === 'company') as any)?.name || 'Restaurant';

async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildBackup(): Promise<BackupFile> {
  const payload = dumpAll();
  return { app: APP_ID, format: 1, createdAt: new Date().toISOString(), createdBy: currentUser()?.fullName ?? '—', company: companyName(), counts: countsOf(payload), sha256: await sha256(JSON.stringify(payload)), payload };
}

export function backupFilename(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `RESTO-1-sauvegarde-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}h${p(d.getMinutes())}.json`;
}

function saveFile(text: string, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/** Télécharge un fichier de sauvegarde complet. */
/** Fichier chiffré (facultatif) : seul le mot de passe choisi permet de le relire. */
export interface LockedBackup { app: typeof APP_ID; format: 2; locked: true; createdAt: string; company: string; box: { salt: string; iv: string; data: string } }
export class BackupLockedError extends Error { constructor(msg = 'Ce fichier de sauvegarde est protégé par un mot de passe.') { super(msg); this.name = 'BackupLockedError'; } }

export async function downloadBackup(reason = 'manuelle', password?: string): Promise<BackupFile> {
  const b = await buildBackup();
  if (password) {
    if (password.length < 6) throw new Error('Mot de passe du fichier : 6 caractères au moins.');
    const locked: LockedBackup = { app: APP_ID, format: 2, locked: true, createdAt: b.createdAt, company: b.company, box: await encryptText(JSON.stringify(b), password) };
    saveFile(JSON.stringify(locked), backupFilename().replace('.json', '-protege.json'));
  } else saveFile(JSON.stringify(b), backupFilename());
  await setMeta('lastFileBackup', b.createdAt);
  await audit('backup.file', `Fichier de sauvegarde téléchargé (${reason}) : ${countsText(b.counts)}`, 'low');
  return b;
}

/** Lit et vérifie un fichier de sauvegarde (bon logiciel, fichier complet et non modifié). */
export async function readBackup(file: File | string, password?: string): Promise<BackupFile> {
  let b: BackupFile;
  try { b = JSON.parse(typeof file === 'string' ? file : await file.text()); } catch { throw new Error('Ce fichier est illisible : ce n’est pas une sauvegarde RESTO-1.'); }
  const lk = b as unknown as LockedBackup;
  if (lk?.app === APP_ID && lk.locked) {
    if (!password) throw new BackupLockedError();
    try { b = JSON.parse(await decryptText(lk.box, password)); } catch { throw new BackupLockedError('Mot de passe du fichier incorrect.'); }
  }
  if (b?.app !== APP_ID || !b.payload || typeof b.payload !== 'object') throw new Error('Ce fichier n’est pas une sauvegarde RESTO-1.');
  if (b.sha256 !== (await sha256(JSON.stringify(b.payload)))) throw new Error('Ce fichier de sauvegarde est abîmé ou a été modifié : il ne peut pas être restauré.');
  return b;
}

// ---------- Copies sur l'appareil (une par jour, et avant chaque action risquée) ----------
export type LocalCopy = CopyInfo & { counts: Counts };
const MAX_DAILY = 7, MAX_BEFORE = 5;
let copiesCache: LocalCopy[] = [];
/** Liste des copies (fiches courtes, sans les données), la plus récente d'abord. */
export const localCopies = (): LocalCopy[] => copiesCache;
export async function refreshCopies() {
  copiesCache = ((await copiesList()) as LocalCopy[]).sort((a, b) => b.at.localeCompare(a.at));
  return copiesCache;
}
export const localCopyData = (id: string): Promise<Data> => copyData(id);

export async function createLocalCopy(reason: string): Promise<LocalCopy | undefined> {
  try {
    const data = dumpAll();
    const c: LocalCopy = { id: `lc_${Date.now()}`, at: new Date().toISOString(), reason, byName: currentUser()?.fullName, counts: countsOf(data) };
    const list = [c, ...(await refreshCopies())];
    const daily = list.filter((x) => x.reason === 'Copie du jour');
    const other = list.filter((x) => x.reason !== 'Copie du jour');
    const drop = [...daily.slice(MAX_DAILY), ...other.slice(MAX_BEFORE)].map((x) => x.id);
    await copyPut(c, data, drop);
    await refreshCopies();
    await setMeta('copiesVersion', Date.now()); // rafraîchit l'écran
    return c;
  } catch { return undefined; } // manque de place : le fichier et le cloud restent les sauvegardes principales
}

/**
 * Copie de sécurité avant une mise à jour du logiciel (1.8.6) : au premier démarrage d'une nouvelle version, AVANT toute
 * mise à jour des droits, une copie complète des données est gardée sur l'appareil (Paramètres › Sauvegardes › Copies sur
 * cet appareil, « Avant la mise à jour … »). Une seule fois par version et par appareil ; réessayée au démarrage suivant si
 * l'appareil manquait de place.
 */
export async function preUpdateCopy(version: string) {
  if (getMeta<string>('preUpdateCopy', '') === version) return;
  const data = dumpAll();
  if (countsOf(data).users > 0 && !(await createLocalCopy(`Avant la mise à jour ${version}`))) return;
  await setMeta('preUpdateCopy', version);
}

/** Une copie complète par jour sur l'appareil (dès qu'une personne connectée l'utilise). */
export async function dailyLocalCopy() {
  if (!currentUser()) return;
  await refreshCopies();
  const today = new Date().toDateString();
  if (localCopies().some((c) => c.reason === 'Copie du jour' && new Date(c.at).toDateString() === today)) return;
  await createLocalCopy('Copie du jour');
}

// ---------- Copies dans le cloud ----------
function cloudHeaders() {
  const cfg = getCloud();
  if (!cfg) throw new Error("Cet appareil n'est pas relié au cloud.");
  return { cfg, headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.accessToken}`, 'Content-Type': 'application/json' } };
}

/** Copie complète dans le cloud, relue ensuite pour vérifier qu'elle est bien enregistrée. */
export async function cloudCopy(label: string) {
  await syncNow(); // rafraîchit la connexion et envoie ce qui attend
  const { cfg, headers } = cloudHeaders();
  const data = dumpAll();
  const counts = countsOf(data);
  const full = `${label} · ${counts.total} fiches`;
  const res = await fetch(`${cfg.url}/rest/v1/backups?select=id`, { method: 'POST', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify({ label: full, device: getMeta('deviceName', ''), data }) });
  if (!res.ok) throw new Error(`Copie refusée par le cloud (${res.status}).`);
  const rows = await res.json().catch(() => []);
  if (!Array.isArray(rows) || !rows[0]?.id) throw new Error('La copie n’a pas été confirmée par le cloud : réessayez.');
  const chk = await fetch(`${cfg.url}/rest/v1/backups?select=users:data->users,sales:data->sales&id=eq.${rows[0].id}`, { headers });
  const back = chk.ok ? ((await chk.json())[0] ?? {}) : {};
  if ((back.users?.length ?? -1) !== (data.users?.length ?? 0) || (back.sales?.length ?? -1) !== (data.sales?.length ?? 0)) throw new Error('La copie relue dans le cloud ne correspond pas aux données : réessayez.');
  await setMeta('lastCloudCopy', new Date().toISOString());
  await audit('backup.cloud', `Copie enregistrée dans le cloud et vérifiée (${full})`, 'low');
  return counts;
}

export interface CloudCopyInfo { id: string; created_at: string; label: string; device: string }
export async function listCloudCopies(): Promise<CloudCopyInfo[]> {
  const { cfg, headers } = cloudHeaders();
  const res = await fetch(`${cfg.url}/rest/v1/backups?select=id,created_at,label,device&order=created_at.desc&limit=60`, { headers });
  if (!res.ok) throw new Error(`Liste des copies indisponible (${res.status}).`);
  return res.json();
}
export async function fetchCloudCopy(id: string): Promise<Data> {
  const { cfg, headers } = cloudHeaders();
  const res = await fetch(`${cfg.url}/rest/v1/backups?select=data&id=eq.${encodeURIComponent(id)}`, { headers });
  const rows = res.ok ? await res.json() : [];
  if (!rows[0]?.data) throw new Error('Copie introuvable dans le cloud.');
  return rows[0].data;
}

/** Copie quotidienne automatique dans le cloud, faite par l'appareil d'un responsable une fois tout synchronisé. */
export async function autoCloudCopy() {
  const u = currentUser();
  if (!u || !getCloud() || !navigator.onLine || !can(u, perm('backup', 'add'))) return;
  const last = getMeta<string | null>('lastCloudCopy', null);
  if (last && Date.now() - new Date(last).getTime() < 24 * 3600 * 1000) return;
  await syncNow();
  if (syncStatus().state !== 'ok' || (await outboxCount())) return; // pas encore à jour : on réessaiera
  // Un autre appareil a déjà fait la copie automatique du jour : pas de doublon.
  try {
    const recent = await listCloudCopies();
    const auto = recent.find((c) => c.label?.startsWith('Automatique'));
    if (auto && Date.now() - new Date(auto.created_at).getTime() < 20 * 3600 * 1000) { await setMeta('lastCloudCopy', auto.created_at); return; }
  } catch { return; }
  try { await cloudCopy('Automatique quotidienne'); } catch { /* réessaiera plus tard */ }
}

let timer: ReturnType<typeof setInterval> | undefined;
/** Sauvegardes automatiques : vérifiées au démarrage puis toutes les 10 minutes. */
export function startAutoBackups() {
  const run = () => { dailyLocalCopy(); autoCloudCopy(); };
  refreshCopies();
  if (getMeta('localCopies', null)) setMeta('localCopies', null); // ancien emplacement (version 0.10.0), trop lourd en mémoire
  clearInterval(timer);
  timer = setInterval(run, 10 * 60 * 1000);
  setTimeout(run, 5000);
}

// ---------- Confirmation forte ----------
export const PHRASES = { restore: 'RESTAURER', operations: 'EFFACER LES OPÉRATIONS', all: 'TOUT EFFACER' } as const;
const norm = (s: string) => s.trim().toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
export const phraseOk = (typed: string, phrase: string) => norm(typed) === norm(phrase);

async function confirmStrong(password: string, typed: string, phrase: string, right: string): Promise<User> {
  const me = currentUser();
  if (!me || !can(me, right)) throw new Error('Vous n’avez pas le droit de faire cette opération.');
  if (!phraseOk(typed, phrase)) throw new Error(`Tapez exactement « ${phrase} » pour confirmer.`);
  if (!(await verifySecret(password, me.passwordHash))) throw new Error('Mot de passe incorrect : rien n’a été modifié.');
  return me;
}

/** Sauvegarde de sécurité juste avant une action qui remplace ou efface des données. */
async function safetyBackup(what: string) {
  await downloadBackup(`avant ${what}`);
  await createLocalCopy(`Avant ${what}`);
  if (getCloud() && navigator.onLine) { try { await cloudCopy(`Avant ${what}`); } catch { /* le fichier et la copie locale suffisent */ } }
}

/** Remet les données d'une sauvegarde (le journal d'activité est gardé tel quel). */
/** « complete » (par défaut) : remet seulement ce qui manque, sans toucher à ce qui existe aujourd'hui.
 *  « replace » : revient exactement à la sauvegarde (ce qui a été fait depuis est retiré). */
export type RestoreMode = 'complete' | 'replace';

/** Ce que ferait la restauration : fiches remises, fiches plus récentes gardées, actions faites depuis la sauvegarde. */
export function restorePlan(data: Data, createdAt?: string) {
  let missing = 0, newer = 0, added = 0;
  for (const t of TABLES) {
    if (KEEP.includes(t) || !Array.isArray(data[t])) continue;
    const inBackup = new Set(data[t].map((r) => r.id));
    const now = new Map(allWithDeleted(t).map((x) => [x.id, x]));
    for (const r of data[t]) {
      if (r.deleted) continue;
      const cur = now.get(r.id);
      if (!cur) missing++;
      else if (cur.updatedAt > r.updatedAt) newer++;
    }
    added += all(t).filter((r) => !inBackup.has(r.id)).length;
  }
  const since = createdAt ? all<BaseRecord & { at: string; action: string; details: string; userName?: string }>('audit').filter((a) => a.at > createdAt).sort((a, b) => b.at.localeCompare(a.at)) : [];
  return { missing, newer, added, since };
}

/** Remet les données d'une sauvegarde (le journal d'activité est gardé tel quel). */
export async function restoreData(data: Data, label: string, password: string, typed: string, mode: RestoreMode = 'complete') {
  await confirmStrong(password, typed, PHRASES.restore, perm('backup', 'validate'));
  if (!live(data.users).length) throw new Error('Cette sauvegarde ne contient aucun compte : elle ne peut pas être restaurée.');
  await safetyBackup('restauration');
  const clean: Data = {};
  for (const t of TABLES) {
    if (KEEP.includes(t) || !Array.isArray(data[t])) continue;
    // Compléter : seulement les fiches absentes aujourd'hui (jamais de remplacement silencieux d'une fiche existante).
    const now = new Set(allWithDeleted(t).map((x) => x.id));
    clean[t] = mode === 'replace' ? data[t] : data[t].filter((r) => !r.deleted && !now.has(r.id));
  }
  await restoreAll(clean, mode === 'replace' ? 'replace' : 'merge');
  const n = Object.values(clean).reduce((s, l) => s + l.length, 0);
  await audit('backup.restore', mode === 'replace' ? `Retour exact à ${label} : ${countsText(countsOf(clean))}` : `Restauration de ${label} en complétant : ${n} fiche(s) manquante(s) remise(s), rien d’existant n’a été remplacé`, 'high');
  syncNow();
  return n;
}

/** Nouvel appareil (premier lancement) : reprend les données d'un fichier de sauvegarde. */
export async function restoreOnNewDevice(b: BackupFile) {
  if (all('users').length) throw new Error('Cet appareil contient déjà des comptes : utilisez Sauvegardes → Restaurer.');
  if (!live(b.payload.users).length) throw new Error('Cette sauvegarde ne contient aucun compte.');
  const clean: Data = {};
  for (const t of TABLES) if (Array.isArray(b.payload[t])) clean[t] = b.payload[t];
  await restoreAll(clean, 'merge');
  await audit('backup.transfer', `Appareil installé depuis la sauvegarde du ${new Date(b.createdAt).toLocaleString('fr-FR')} (${b.company})`, 'high');
}

async function markDeleted(tables: TableName[]) {
  for (const t of tables) {
    const rows = all(t);
    if (rows.length) await save(t, rows.map((r) => ({ id: r.id, deleted: true })));
  }
}

/** Remise à zéro des opérations : ventes, dépenses, caisse, versements, menus du jour. Le reste est gardé. */
export async function resetOperations(password: string, typed: string) {
  await confirmStrong(password, typed, PHRASES.operations, 'system.reset');
  const before = countsOf();
  await safetyBackup('remise à zéro des opérations');
  await markDeleted(OPERATION_TABLES);
  await audit('system.reset.operations', `Remise à zéro des opérations : ${before.sales} vente(s), ${before.expenses} dépense(s), ${before.payouts} versement(s), ${before.closings} journée(s) de caisse effacés (sauvegarde faite juste avant)`, 'high');
  syncNow();
}

/** Remise à zéro complète : retour au premier lancement (aucun compte, aucun mot de passe par défaut). */
export async function resetAll(password: string, typed: string) {
  await confirmStrong(password, typed, PHRASES.all, 'system.reset');
  await safetyBackup('remise à zéro complète');
  await audit('system.reset.all', 'Remise à zéro complète : retour au premier lancement (sauvegarde faite juste avant)', 'high');
  // Les comptes en dernier : l'écran de premier lancement n'apparaît qu'une fois tout le reste effacé.
  await markDeleted(TABLES.filter((t) => !KEEP.includes(t) && t !== 'roles' && t !== 'users'));
  // Rôles et catégories d'origine (identifiants fixes : identiques sur tous les appareils).
  await save('roles', DEFAULT_ROLES.map((r) => ({ ...r, deleted: false })));
  const custom = all('roles').filter((r) => !DEFAULT_ROLES.some((d) => d.id === r.id));
  if (custom.length) await save('roles', custom.map((r) => ({ id: r.id, deleted: true })));
  await save('expenseCategories', DEFAULT_CATEGORIES.map(([id, name, flow, imputation], i) => ({ id, name, flow, imputation, active: true, order: i + 1, deleted: false })));
  await markDeleted(['users']);
  await setMeta('session', null);
  syncNow();
}
