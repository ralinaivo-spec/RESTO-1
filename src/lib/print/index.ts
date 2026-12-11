// Repris de TSENA-1 et adapté à RESTO-1 (papier de la fenêtre d'impression = réglage du ticket, historique de l'appareil).
// Imprimantes : celles de cet appareil (gardées sur l'appareil), les postes d'impression partagés
// (via le cloud : un téléphone sans Bluetooth envoie, le poste relié à l'imprimante imprime).
import { useEffect, useState } from 'react';
import { all, get, getMeta, newId, nowIso, remove, save, setMeta, useMeta, useTable, type BaseRecord } from '../db';
import { currentUser } from '../auth';
import { checkRemote, getCloud, syncNow } from '../sync';
import { company } from '../settings';
import { defaultMargins, colsOf, type Block, type Margins, type Paper, type PrintDoc } from './doc';
import { charsetProbe, encodeDoc, type Charset } from './escpos';
import { connectSilently, disconnectRaw, keepAlive, shareImage, systemPrint, writeRaw, type BtSpeed } from './devices';

export * from './doc';
export { CHARSETS, type Charset } from './escpos';
export { BT_SPEEDS, btRemembers, connectSilently, linkState, onLinkChange, type BtSpeed, type LinkState } from './devices';
export { support, pairBluetooth, pairUsb, pairSerial, docHtml, btConnected } from './devices';

export type PrinterKind = 'system' | 'bluetooth' | 'usb' | 'serial';
export const KINDS: Record<PrinterKind, string> = {
  bluetooth: 'Bluetooth (direct)',
  usb: 'USB (direct)',
  serial: 'Port série / Bluetooth appairé',
  system: 'Fenêtre d’impression de l’appareil',
};
export interface Printer {
  id: string;
  name: string;
  kind: PrinterKind;
  paper: Paper;
  charset: Charset;
  logo: boolean;
  cut: boolean;
  ref?: string;        // identifiant de l'appareil appairé
  deviceName?: string; // nom donné par l'imprimante
  baud?: number;
  /** Déconnectée volontairement (libérée pour un autre appareil) : rien n'est envoyé tant qu'on ne la reconnecte pas. */
  paused?: boolean;
  /** Taille des paquets Bluetooth (par défaut : sûr, 20 octets). */
  btSpeed?: BtSpeed;
  /** Ancien réglage : espace blanc en bas du ticket (mm). Remplacé par margins.bottom. */
  feedMm?: number;
  /** Marges du ticket en mm (haut, bas, gauche, droite). */
  margins?: Margins;
}
export interface PrintStation extends BaseRecord { name: string; printerName?: string; paper?: Paper; lastSeen?: string; deviceId?: string; /** L'imprimante du poste attend un clic « Reconnecter » sur le poste. */ alert?: string | null }
export interface PrintJob extends BaseRecord { fromDevice?: string; stationId: string; doc: PrintDoc; copies: number; status: 'pending' | 'done' | 'error'; retryAt?: string; attempts?: number; lastError?: string; byName?: string; printedAt?: string; error?: string }

/** Choix toujours disponibles, sans réglage. */
export const SYSTEM_PRINTER: Printer = { id: '@system', name: 'Fenêtre d’impression de l’appareil', kind: 'system', paper: '80', charset: 'cp850', logo: true, cut: false };
export const SHARE_TARGET = '@share';

export const usePrinters = () => useMeta<Printer[]>('printers', []);
export const getPrinters = () => getMeta<Printer[]>('printers', []);
export async function savePrinter(p: Printer) {
  const list = getPrinters();
  await setMeta('printers', list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [...list, p]);
}
export async function deletePrinter(id: string) {
  const p = getPrinters().find((x) => x.id === id);
  if (p && p.kind !== 'system' && p.ref) await disconnectRaw(p.kind, p.ref).catch(() => {});
  await setMeta('printers', getPrinters().filter((p) => p.id !== id));
  if (getMeta('printDefault', '') === id) await setMeta('printDefault', '');
}

/** Ce que l'on peut choisir au moment d'imprimer : imprimantes de l'appareil, postes partagés, fenêtre système, image. */
export interface Target { id: string; label: string; detail: string; kind: 'printer' | 'station' | 'share'; online?: boolean }
export function useTargets(): Target[] {
  const printers = usePrinters();
  const stations = useTable<PrintStation>('printStations');
  const myStation = useMeta<{ stationId: string } | null>('myStation', null);
  const jobs = useTable<PrintJob>('printJobs');
  const t: Target[] = printers.map((p) => ({ id: p.id, label: p.name, detail: `${KINDS[p.kind]} · ${p.paper === 'a4' ? 'A4' : p.paper + ' mm'}${p.paused ? ' · déconnectée de cet appareil' : ''}`, kind: 'printer' }));
  for (const s of stations) {
    if (s.id === myStation?.stationId) continue;
    const online = !!s.lastSeen && Date.now() - new Date(s.lastSeen).getTime() < 3 * 60_000;
    t.push({ id: 'station:' + s.id, label: s.name, detail: `Poste d’impression partagé${s.printerName ? ' · ' + s.printerName : ''}${online ? '' : ' · hors ligne'}${s.alert ? ' · imprimante à reconnecter sur le poste' : ''}${(() => { const n = jobs.filter((j) => j.stationId === s.id && j.status === 'pending').length; return n ? ` · ${n} en attente` : ''; })()}`, kind: 'station', online: online && !s.alert });
  }
  t.push({ id: SYSTEM_PRINTER.id, label: SYSTEM_PRINTER.name, detail: 'AirPrint, imprimantes installées sur l’ordinateur, PDF…', kind: 'printer' });
  t.push({ id: SHARE_TARGET, label: 'Partager en image', detail: 'WhatsApp, Messenger, enregistrer dans les photos…', kind: 'share' });
  return t;
}

/** Le papier de la fenêtre d'impression suit le réglage « Ticket » de RESTO-1. */
export const findPrinter = (id: string): Printer | undefined =>
  id === SYSTEM_PRINTER.id ? { ...SYSTEM_PRINTER, paper: String(company().ticket.paper) as Paper, logo: company().ticket.showLogo } : getPrinters().find((p) => p.id === id);

/** Marges de l'imprimante (réglage de sa fiche, sinon 2 cm haut / bas et 1,5 cm gauche / droite). */
export const marginsOf = (p?: Pick<Printer, 'margins' | 'feedMm' | 'paper'>): Margins => ({ ...defaultMargins(p?.paper ?? '58'), ...(p?.feedMm != null ? { bottom: p.feedMm } : {}), ...(p?.margins ?? {}) });

/** Imprime sur une imprimante de cet appareil. */
export async function printOn(p: Printer, doc: PrintDoc, copies = 1, silent = false) {
  const logo = p.logo ? company().logo ?? '' : null; // null : pas de logo sur cette imprimante
  if (p.kind === 'system') return systemPrint(doc, p.paper, logo, copies, marginsOf(p));
  if (!p.ref) throw new Error(`L’imprimante « ${p.name} » n’est pas encore appairée : ouvrez Paramètres → Imprimantes.`);
  if (p.paused) throw Object.assign(new Error(`L’imprimante « ${p.name} » est déconnectée de cet appareil : Paramètres → Imprimantes → « Reconnecter », ou imprimez sur le poste d’impression partagé.`), { name: 'PrinterPaused' });
  const data = await encodeDoc(doc, { cols: colsOf(p.paper), charset: p.charset, cut: p.cut, logo, copies, margins: marginsOf(p) });
  await writeRaw(p.kind, p.ref, data, p.baud, p.deviceName, p.btSpeed, silent);
  void clearStationAlert(p.id); // l'imprimante répond : le poste peut reprendre les tickets en attente
}

/** L'imprimante du poste fonctionne de nouveau : on retire l'alerte et on relance les tickets en attente. */
async function clearStationAlert(printerId: string) {
  const mine = getMeta<{ stationId: string; printerId: string } | null>('myStation', null);
  if (!mine || mine.printerId !== printerId) return;
  if (getMeta<string | null>('stationNeedsTap', null)) await setMeta('stationNeedsTap', null);
  if (get<PrintStation>('printStations', mine.stationId)?.alert) await save('printStations', { id: mine.stationId, alert: null });
  bumpRetry();
}
/** Retire des tickets envoyés à un poste (doublons, tickets qui ne sont plus utiles). */
/** Relance un ticket en attente ou en erreur sur son poste (le poste réessaie tout de suite). */
export async function retryJob(j: PrintJob) {
  await save('printJobs', { id: j.id, status: 'pending', error: null as unknown as undefined, retryAt: nowIso() });
  sentJobs.set(j.id, get<PrintStation>('printStations', j.stationId)?.name ?? 'poste'); warned.delete(j.id);
  syncNow();
}
/** Réimprime un ticket déjà sorti : nouvel envoi du même document au même poste. */
export async function reprintJob(j: PrintJob) { return printTo('station:' + j.stationId, j.doc, j.copies || 1); }
export async function cancelJobs(ids: string[]) { for (const id of ids) await remove('printJobs', id); syncNow(); }

/** Déconnecte l'imprimante de cet appareil sans la supprimer (pour l'associer à un autre appareil). */
export async function disconnectPrinter(p: Printer) {
  if (p.kind !== 'system' && p.ref) await disconnectRaw(p.kind, p.ref);
  await savePrinter({ ...p, paused: true });
  const mine = getMeta<{ stationId: string; printerId: string } | null>('myStation', null);
  if (mine?.printerId === p.id) await stopStation(); // un autre appareil va devenir le poste
}
/** Reconnecte l'imprimante (à appeler depuis un clic). */
export async function reconnectPrinter(p: Printer) {
  const q = { ...p, paused: false };
  if (q.kind !== 'system' && q.ref) await writeRaw(q.kind, q.ref, new Uint8Array([0x1b, 0x40]), q.baud, q.deviceName, q.btSpeed);
  await savePrinter(q);
  await clearStationAlert(q.id);
}

/** Imprime le ticket « Test des accents » pour trouver le bon jeu de caractères. */
export async function printCharsetProbe(p: Printer) {
  if (p.kind === 'system') throw new Error('Le test des accents ne concerne que les imprimantes Bluetooth, USB ou port série.');
  if (!p.ref) throw new Error('Cherchez d’abord l’imprimante.');
  await writeRaw(p.kind, p.ref, charsetProbe(), p.baud, p.deviceName, p.btSpeed);
}

/** Imprime vers un choix (imprimante, poste partagé ou image). Renvoie un message pour l'utilisateur. */
export async function printTo(targetId: string, doc: PrintDoc, copies = 1): Promise<string> {
  await setMeta('printDefault', targetId);
  if (targetId === SHARE_TARGET) { await shareImage(doc, String(company().ticket.paper) as Paper, company().logo ?? ''); await logPrint(targetId, 'Partagé en image', doc, copies); return 'Image prête'; }
  if (targetId.startsWith('station:')) {
    const stationId = targetId.slice(8);
    const st = get<PrintStation>('printStations', stationId);
    if (!getCloud()) throw new Error('Le cloud n’est pas relié : impossible d’envoyer au poste d’impression.');
    const [job] = await save('printJobs', { stationId, doc, copies, status: 'pending', byName: currentUser()?.fullName, fromDevice: getMeta('deviceId', '') });
    sentJobs.set(job.id, st?.name ?? 'poste');
    await logPrint(targetId, st?.name ?? 'Poste d’impression', doc, copies);
    syncNow();
    return st?.alert ? `Envoyé à « ${st.name} » : le ticket attend qu’on clique « Reconnecter l’imprimante » sur ce poste` : `Envoyé à « ${st?.name ?? 'poste'} » : impression dans quelques secondes`;
  }
  const p = findPrinter(targetId);
  if (!p) throw new Error('Imprimante introuvable sur cet appareil.');
  await printOn(p, doc, copies);
  await logPrint(targetId, p.name, doc, copies);
  return p.kind === 'system' ? 'Fenêtre d’impression ouverte' : `Imprimé sur « ${p.name} »`;
}

/** Impression rapide sur le choix habituel de l'appareil (ex. ticket automatique après une vente). */
export function defaultTarget(): string {
  const d = getMeta<string>('printDefault', '');
  if (d === SYSTEM_PRINTER.id || d === SHARE_TARGET) return d;
  if (d.startsWith('station:') && get('printStations', d.slice(8))) return d;
  if (getPrinters().some((p) => p.id === d)) return d;
  return getPrinters()[0]?.id ?? SYSTEM_PRINTER.id;
}

// ---------- Poste d'impression partagé ----------
export async function makeStation(name: string, printerId: string) {
  const p = findPrinter(printerId);
  const prev = getMeta<{ stationId: string } | null>('myStation', null);
  // Imprimante « déconnectée » sur cet appareil : le poste la reprend (appelé depuis un clic).
  let alert: string | null = null;
  if (p && p.paused) { try { await reconnectPrinter(p); } catch (e: any) { await savePrinter({ ...p, paused: false }); alert = e?.message ?? 'à reconnecter'; } }
  const [st] = await save('printStations', { id: prev?.stationId || newId(), name, printerName: p?.name, paper: p?.paper, lastSeen: nowIso(), deviceId: getMeta('deviceId', ''), alert });
  await setMeta('myStation', { stationId: st.id, printerId });
  await setMeta('stationNeedsTap', alert);
}
export async function stopStation() {
  const mine = getMeta<{ stationId: string } | null>('myStation', null);
  if (mine) await remove('printStations', mine.stationId);
  await setMeta('myStation', null);
}

/** Tourne sur le poste d'impression : imprime les tickets envoyés par les autres appareils. */
export function usePrintStationWorker() {
  const mine = useMeta<{ stationId: string; printerId: string } | null>('myStation', null);
  const jobs = useTable<PrintJob>('printJobs');
  const [retry, setRetry] = useState(0);
  useEffect(() => { const f = () => setRetry((n) => n + 1); retrySubs.add(f); return () => { retrySubs.delete(f); }; }, []);
  useEffect(() => {
    if (!mine) return;
    const beat = () => save('printStations', { id: mine.stationId, lastSeen: nowIso() });
    beat();
    const b = setInterval(beat, 60_000);
    // Réception rapide des tickets : petite vérification toutes les 2 s (quelques octets), synchronisation complète
    // seulement s'il y a du nouveau.
    const s = setInterval(() => { if (!document.hidden) void checkRemote(); }, 2_000);
    const r = setInterval(() => bumpRetry(), 20_000); // réessaie seul les tickets en attente (imprimante rallumée…)
    return () => { clearInterval(b); clearInterval(s); clearInterval(r); };
  }, [mine?.stationId]);
  // Poste : connexion à l'imprimante dès l'ouverture (sans attendre un ticket), maintien de la liaison et écran allumé.
  const printers = usePrinters();
  const printer = mine ? printers.find((x) => x.id === mine.printerId) : undefined;
  const wakeOn = useMeta<boolean>('stationWakeLock', true);
  useEffect(() => {
    if (!mine || !printer || printer.kind === 'system' || !printer.ref || printer.paused) return;
    const p = printer;
    void connectSilently(p.kind as 'bluetooth', p.ref!, p.deviceName)
      .then(() => clearStationAlert(p.id))
      .catch(async (e: any) => { await setMeta('stationNeedsTap', e?.message ?? 'Imprimante à reconnecter'); await save('printStations', { id: mine.stationId, alert: e?.message ?? 'à reconnecter' }); });
    const stop = keepAlive(p.kind as 'bluetooth', p.ref!, p.deviceName);
    return stop;
  }, [mine?.stationId, printer?.id, printer?.ref, printer?.paused]);
  useWakeLock(!!mine && wakeOn !== false);
  useEffect(() => {
    if (!mine) return;
    const todo = jobs.filter((j) => j.stationId === mine.stationId && j.status === 'pending' && Date.now() - new Date(j.createdAt).getTime() < 24 * 3600_000 && !busy.has(jobKey(j)));
    if (!todo.length) return;
    (async () => {
      for (const j of todo.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        busy.add(jobKey(j));
        const p = findPrinter(mine.printerId);
        try {
          if (!p) throw new Error('Imprimante du poste introuvable');
          await printOn(p, j.doc, j.copies || 1, true);
          await save('printJobs', { id: j.id, status: 'done', printedAt: nowIso(), lastError: null as unknown as undefined });
        } catch (e: any) {
          const msg = e?.message ?? String(e);
          if (needsTap(e)) {
            // Le navigateur exige un clic pour se reconnecter (après réouverture du logiciel, imprimante en pause…) :
            // le ticket reste en attente et un bandeau « Reconnecter l'imprimante » s'affiche sur le poste.
            busy.delete(jobKey(j));
            await setMeta('stationNeedsTap', msg);
            await save('printStations', { id: mine.stationId, alert: msg });
            break;
          }
          // Coupure passagère (liaison Bluetooth tombée, imprimante occupée…) : le ticket reste en attente et repart
          // tout seul quelques secondes plus tard (la liaison se reconnecte d'elle-même). Erreur seulement après 6 essais.
          const attempts = (j.attempts ?? 0) + 1;
          if (attempts >= 6 || !p) { await save('printJobs', { id: j.id, status: 'error', error: msg, attempts }); continue; }
          await save('printJobs', { id: j.id, attempts, lastError: msg });
          const key = jobKey(j);
          setTimeout(() => { busy.delete(key); bumpRetry(); }, 3000 * attempts);
          break;
        }
      }
      // Ménage : les impressions de plus de 7 jours sont effacées.
      for (const old of all<PrintJob>('printJobs').filter((x) => x.status !== 'pending' && Date.now() - new Date(x.createdAt).getTime() > 7 * 24 * 3600_000)) await remove('printJobs', old.id);
    })();
  }, [jobs, mine?.stationId, retry]);
}
/** Garde l'écran du poste allumé tant que le logiciel est affiché : écran éteint = page endormie par le téléphone,
 *  liaison Bluetooth coupée et tickets bloqués. Reprise automatique au retour sur l'application. */
let wakeState: 'on' | 'off' | 'unsupported' = 'off';
const wakeSubs = new Set<() => void>();
export const useWakeState = () => { const [, f] = useState(0); useEffect(() => { const g = () => f((n) => n + 1); wakeSubs.add(g); return () => { wakeSubs.delete(g); }; }, []); return wakeState; };
function useWakeLock(on: boolean) {
  useEffect(() => {
    const nav = navigator as any;
    if (!on) return;
    if (!nav.wakeLock) { wakeState = 'unsupported'; wakeSubs.forEach((f) => f()); return; }
    let lock: any = null;
    const take = async () => {
      if (document.hidden) return;
      try { lock = await nav.wakeLock.request('screen'); wakeState = 'on'; lock.addEventListener?.('release', () => { wakeState = 'off'; wakeSubs.forEach((f) => f()); }); }
      catch { wakeState = 'off'; }
      wakeSubs.forEach((f) => f());
    };
    void take();
    const onVis = () => { if (!document.hidden) { void take(); void checkRemote(); bumpRetry(); } };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); try { lock?.release(); } catch { /* */ } wakeState = 'off'; wakeSubs.forEach((f) => f()); };
  }, [on]);
}

const busy = new Set<string>();
const jobKey = (j: PrintJob) => `${j.id}|${j.retryAt ?? ''}`;
/** Erreurs qui demandent seulement de recliquer (le navigateur veut un geste de l'utilisateur pour se reconnecter). */
const needsTap = (e: any) => ['PrinterPaused', 'SecurityError', 'NotFoundError', 'NotAllowedError'].includes(e?.name) || /gesture|geste|user activation|oubliée/i.test(e?.message ?? '');

/** Bandeau sur le poste d'impression quand l'imprimante doit être reconnectée d'un clic. */
export function useStationReconnect() {
  const need = useMeta<string | null>('stationNeedsTap', null);
  const mine = useMeta<{ stationId: string; printerId: string } | null>('myStation', null);
  const pending = useTable<PrintJob>('printJobs').filter((j) => j.stationId === mine?.stationId && j.status === 'pending').length;
  const printersAll = usePrinters(); // toujours appelé (règle des hooks)
  const paused = !!mine && !!printersAll.find((p) => p.id === mine.printerId)?.paused;
  return {
    need: !!mine && (!!need || paused), pending, message: need,
    /** À appeler depuis un clic : reconnecte l'imprimante puis relance les tickets en attente. */
    async reconnect() {
      const p = mine && findPrinter(mine.printerId);
      if (!p) throw new Error('Imprimante du poste introuvable');
      await reconnectPrinter(p); // reprend aussi une imprimante « déconnectée » sur cet appareil
      await setMeta('stationNeedsTap', null);
      if (mine) await save('printStations', { id: mine.stationId, alert: null });
      bumpRetry();
    },
  };
}
const retrySubs = new Set<() => void>();
const bumpRetry = () => retrySubs.forEach((f) => f());

/** Tickets envoyés depuis cet appareil vers un poste : on prévient quand ils sont imprimés (ou en erreur). */
const sentJobs = new Map<string, string>();
export function useSentJobsWatcher(notify: (text: string, kind: 'ok' | 'error') => void) {
  const jobs = useTable<PrintJob>('printJobs');
  useEffect(() => {
    for (const j of jobs) {
      const name = sentJobs.get(j.id);
      if (!name) continue;
      if (j.status === 'pending') continue;
      sentJobs.delete(j.id);
      if (j.status === 'done') notify(`Ticket imprimé sur « ${name} »`, 'ok');
      else notify(`Le poste « ${name} » n’a pas pu imprimer : ${j.error ?? 'erreur'}`, 'error');
    }
  }, [jobs]);
  // Toujours en attente après 25 s : on prévient (poste fermé, imprimante à reconnecter…).
  useEffect(() => {
    // Tant qu'un ticket envoyé attend : petite vérification du cloud toutes les 3 s pour savoir vite s'il est sorti.
    const q = setInterval(() => { if (sentJobs.size && !document.hidden) void checkRemote(); }, 3_000);
    return () => clearInterval(q);
  }, []);
  useEffect(() => {
    const t = setInterval(() => {
      for (const [id, name] of sentJobs) {
        const j = get<PrintJob>('printJobs', id);
        if (!j) { sentJobs.delete(id); continue; }
        if (j.status !== 'pending' || warned.has(id) || Date.now() - new Date(j.createdAt).getTime() < 25_000) continue;
        warned.add(id);
        const st = get<PrintStation>('printStations', j.stationId);
        notify(`« ${j.doc?.title ?? 'Ticket'} » toujours en attente sur « ${name} »${st?.alert ? ' : il faut cliquer « Reconnecter l’imprimante » sur ce poste' : ' : le poste est-il allumé avec RESTO-1 ouvert ?'}`, 'error');
      }
    }, 5_000);
    return () => clearInterval(t);
  }, []);
}
const warned = new Set<string>();

// ---------- Historique des impressions de cet appareil (réimpression) ----------
export interface PrintLogEntry { id: string; at: string; target: string; targetName: string; title: string; doc: PrintDoc; copies: number; by?: string }
const LOG_MAX = 30;
export const usePrintLog = () => useMeta<PrintLogEntry[]>('printLog', []);
async function logPrint(target: string, targetName: string, doc: PrintDoc, copies: number) {
  const e: PrintLogEntry = { id: newId(), at: nowIso(), target, targetName, title: doc.title, doc, copies, by: currentUser()?.fullName };
  await setMeta('printLog', [e, ...getMeta<PrintLogEntry[]>('printLog', [])].slice(0, LOG_MAX));
}
/** Réimprime un document de l'historique (même choix d'imprimante, sinon celui donné). */
export async function reprintLog(e: PrintLogEntry, target = e.target) {
  const mark: Block = { k: 'text', s: '*** RÉIMPRESSION ***', align: 'center', bold: true };
  const doc = JSON.stringify(e.doc.blocks).includes('RÉIMPRESSION') ? e.doc : { ...e.doc, blocks: [mark, ...e.doc.blocks] };
  return printTo(target, doc, e.copies || 1);
}
