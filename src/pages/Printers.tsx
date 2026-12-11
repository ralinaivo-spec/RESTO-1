// Paramètres → Imprimantes : imprimantes à tickets de cet appareil (reprises de TSENA-1).
// Gardées sur l'appareil : chaque tablette, téléphone ou ordinateur a les siennes.
import { useState } from 'react';
import { newId, setMeta, useMeta } from '../lib/db';
import { saveCompany, useCompany } from '../lib/settings';
import {
  BT_SPEEDS, CHARSETS, KINDS, PAPERS, SYSTEM_PRINTER, cancelJobs, colsOf, deletePrinter, disconnectPrinter, makeStation, marginChars, marginsOf, pairBluetooth, pairSerial, pairUsb,
  printCharsetProbe, printOn, reconnectPrinter, reprintJob, reprintLog, retryJob, savePrinter, stopStation, support, testDoc, usePrintLog, usePrinters, useWakeState,
  type BtSpeed, type Charset, type Margins, type Paper, type PrintJob, type PrintStation, type Printer, type PrinterKind,
} from '../lib/print';
import { remove, useTable } from '../lib/db';
import { getCloud } from '../lib/sync';
import { useCan } from '../lib/auth';
import { perm } from '../lib/permissions';
import { frDateTime } from '../lib/format';
import { checkDeviceCode, deviceCode, proposeDeviceCode, usedDeviceCodes, type Sale } from '../lib/sales';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, Select, Sheet, TextInput, Toggle, toast } from '../ui/kit';

const ua = navigator.userAgent;
const isAndroid = /Android/.test(ua);
const isMac = /Macintosh|Mac OS X/.test(ua) && !/iPhone|iPad/.test(ua);
const where = isMac ? 'du Mac (Réglages Système → Bluetooth)' : isAndroid ? 'du téléphone ou de la tablette (Paramètres → Bluetooth)' : 'de l’ordinateur';
const directOk = support.bluetooth || support.usb || support.serial;
const fail = (e: any) => { if (e?.name !== 'NotFoundError' && e?.name !== 'AbortError') toast(e?.message ?? String(e), 'error'); };

export function PrintersTab() {
  const company = useCompany();
  const printers = usePrinters();
  const def = useMeta<string>('printDefault', '');
  const auto = useMeta<boolean>('printAuto', false);
  const [edit, setEdit] = useState<Printer | 'new' | null>(null);
  const test = (p: Printer) => printOn(p, testDoc(company, p.name)).then(() => toast(p.kind === 'system' ? 'Fenêtre d’impression ouverte' : 'Page de test envoyée'), fail);

  return (
    <div className="stack">
      {!directOk && <Notice kind="warn"><strong>Ce navigateur ne peut pas parler directement à une imprimante à tickets.</strong> Ouvrez RESTO-1 dans <strong>Google Chrome</strong> (Android, ordinateur) ou <strong>Microsoft Edge</strong> pour le Bluetooth ou l’USB direct. Ici, vous pouvez imprimer avec la fenêtre d’impression de l’appareil.</Notice>}
      <Card title="Imprimantes de cet appareil" icon="printer" actions={<button className="btn btn-primary" onClick={() => setEdit('new')}><Icon name="printer" /> Ajouter une imprimante</button>}>
        <p className="muted small">Chaque appareil garde ses propres imprimantes. Sans réglage, vous pouvez déjà imprimer avec la fenêtre d’impression de l’appareil ou partager le ticket en image.</p>
        <div className="list" data-testid="printer-list">
          {printers.map((p) => (
            <div key={p.id} className="list-item static">
              <div className="li-main"><div className="li-title">{p.name} {def === p.id && <Badge kind="brand">Par défaut</Badge>}</div>
                <div className="li-sub">{KINDS[p.kind]} · {PAPERS[p.paper]}{p.deviceName ? ` · ${p.deviceName}` : ''}{p.kind !== 'system' && !p.ref ? ' · pas encore appairée' : ''}{p.paused ? ' · déconnectée de cet appareil' : ''}</div></div>
              {p.kind !== 'system' && p.ref && (p.paused
                ? <button className="btn btn-ghost btn-sm" onClick={() => reconnectPrinter(p).then(() => toast(`« ${p.name} » reconnectée à cet appareil`), fail)}>Reconnecter</button>
                : <button className="btn btn-ghost btn-sm" onClick={() => disconnectPrinter(p).then(() => toast(`« ${p.name} » libérée : un autre appareil peut s’y associer`), fail)}>Déconnecter</button>)}
              {!p.paused && <button className="btn btn-ghost btn-sm" onClick={() => test(p)}>Test</button>}
              {def !== p.id && <button className="btn btn-ghost btn-sm" onClick={() => setMeta('printDefault', p.id)}>Par défaut</button>}
              <button className="btn btn-ghost btn-sm" onClick={() => setEdit(p)}>Modifier</button>
            </div>
          ))}
          <div className="list-item static">
            <div className="li-main"><div className="li-title">{SYSTEM_PRINTER.name} {(def === SYSTEM_PRINTER.id || (!def && !printers.length)) && <Badge kind="brand">Par défaut</Badge>}</div>
              <div className="li-sub">Toujours disponible · papier du ticket réglé ci-dessus ({company.ticket.paper} mm)</div></div>
            {def !== SYSTEM_PRINTER.id && <button className="btn btn-ghost btn-sm" onClick={() => setMeta('printDefault', SYSTEM_PRINTER.id)}>Par défaut</button>}
          </div>
        </div>
      </Card>
      <DeviceCodeCard />
      <Card title="À chaque vente" icon="receipt">
        <Toggle label="Imprimer le ticket automatiquement après chaque vente" checked={!!auto} onChange={(v) => setMeta('printAuto', v)}
          hint="Sur l’imprimante par défaut de cet appareil. Sinon, un bouton « Imprimer le ticket » s’affiche après chaque vente." />
        <Toggle label="Code QR du numéro sur les commandes non payées" checked={!!company.ticket.showQr} onChange={(v) => saveCompany({ ticket: { ...company.ticket, showQr: v } }).then(() => toast(v ? 'Code QR ajouté aux tickets de commande' : 'Code QR retiré des tickets'))}
          hint="À activer seulement si la caisse a un lecteur de codes QR (lecteur « 2D »). Sans lecteur, la caissière tape le numéro imprimé en grand en haut du ticket." />
      </Card>
      <StationCard />
      <PrintHistory />
      <details className="card printer-guide">
        <summary><strong>Brancher une imprimante à tickets 58 ou 80 mm (pas à pas)</strong></summary>
        <ol className="guide-steps small">
          <li><strong>Allumez l’imprimante</strong> (papier en place) et ouvrez RESTO-1 dans <strong>Chrome</strong> ou <strong>Edge</strong>.</li>
          <li><strong>Ajouter une imprimante</strong> → Branchement <strong>« Bluetooth (direct) »</strong> → <strong>Chercher l’imprimante</strong> → choisissez son nom (ex. <em>KPrinter_6193</em>) → Associer.</li>
          <li>Son nom n’apparaît pas ? Appairez-la d’abord dans les réglages Bluetooth {where} (code souvent <strong>0000</strong> ou <strong>1234</strong>), puis choisissez <strong>« Port série / Bluetooth appairé »</strong>.</li>
          <li>Avec un câble USB : <strong>« USB (direct) »</strong> → choisissez <em>POS-58</em> ou <em>POS-80</em>.</li>
          <li>Choisissez le papier (58 ou 80 mm), puis <strong>Test des accents</strong> : gardez la lettre dont la ligne <em>é è à ç</em> est bien écrite.</li>
          <li>Enregistrez et mettez-la <strong>« Par défaut »</strong>.</li>
        </ol>
      </details>
      {edit && <PrinterForm printer={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function PrinterForm({ printer, onClose }: { printer?: Printer; onClose: () => void }) {
  const company = useCompany();
  const firstKind: PrinterKind = support.bluetooth ? 'bluetooth' : support.usb ? 'usb' : 'system';
  const [p, setP] = useState<Printer>(printer ?? { id: newId(), name: '', kind: firstKind, paper: String(company.ticket.paper) as Paper, charset: 'cp850', logo: true, cut: false });
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Printer>) => setP({ ...p, ...patch });
  const available = (k: PrinterKind) => k === 'system' || support[k];
  const direct = p.kind !== 'system';

  async function pair() {
    setBusy(true);
    try {
      const r = p.kind === 'bluetooth' ? await pairBluetooth() : p.kind === 'usb' ? await pairUsb() : await pairSerial();
      setP({ ...p, ref: r.ref, deviceName: r.name, name: p.name || r.name });
      toast(`Imprimante trouvée : ${r.name}`);
    } catch (e: any) { fail(e); } finally { setBusy(false); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!p.name.trim()) return toast('Donnez un nom à l’imprimante.', 'error');
    await savePrinter({ ...p, name: p.name.trim() });
    toast('Imprimante enregistrée'); onClose();
  }

  return (
    <Sheet title={printer ? 'Modifier l’imprimante' : 'Ajouter une imprimante'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <TextInput label="Nom de l’imprimante" required hint="Le nom choisi au moment d’imprimer, ex. « Ticket caisse »." value={p.name} onChange={(e) => set({ name: e.target.value })} />
        <strong>Branchement</strong>
        <div className="choice-list">
          {(['bluetooth', 'usb', 'serial', 'system'] as PrinterKind[]).map((k) => (
            <label key={k} className={`choice ${p.kind === k ? 'is-on' : ''} ${available(k) ? '' : 'is-disabled'}`}>
              <input type="radio" name="kind" disabled={!available(k)} checked={p.kind === k} onChange={() => set({ kind: k, ref: undefined, deviceName: undefined })} />
              <span className="choice-text"><strong>{KINDS[k]}</strong><span className="small muted">{{
                bluetooth: available(k) ? 'Android (Chrome), ordinateur (Chrome/Edge). Allumez l’imprimante avant de chercher.' : 'Pas disponible sur ce navigateur : utilisez Chrome ou Edge.',
                usb: available(k) ? 'Ordinateur avec Chrome ou Edge, imprimante branchée par câble.' : 'Pas disponible sur ce navigateur.',
                serial: available(k) ? 'Imprimante Bluetooth « classique » déjà appairée dans les réglages Bluetooth, ou câble USB-série.' : 'Pas disponible sur ce navigateur.',
                system: 'Tous les appareils : la fenêtre d’impression s’ouvre, vous y choisissez l’imprimante.',
              }[k]}</span></span>
            </label>
          ))}
        </div>
        {direct && (
          <div className="row">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={pair}>{p.ref ? 'Chercher une autre imprimante' : 'Chercher l’imprimante'}</button>
            {p.ref ? <Badge kind="ok">Appairée : {p.deviceName}</Badge> : <span className="small muted">Une liste des appareils proches va s’ouvrir.</span>}
          </div>
        )}
        <Select label="Papier" value={p.paper} onChange={(e) => set({ paper: e.target.value as Paper })} options={(['58', '80'] as Paper[]).map((k) => ({ value: k, label: PAPERS[k] }))} />
        {direct && <Select label="Jeu de caractères (accents)" value={p.charset} onChange={(e) => set({ charset: e.target.value as Charset })} options={(Object.keys(CHARSETS) as Charset[]).filter((k) => k !== 'cp858').map((k) => ({ value: k, label: CHARSETS[k] }))} />}
        {p.kind === 'bluetooth' && <Select label="Envoi Bluetooth" hint="Si le ticket s’arrête au milieu : choisissez le plus lent." value={p.btSpeed ?? 'safe'} onChange={(e) => set({ btSpeed: e.target.value as BtSpeed })} options={(Object.keys(BT_SPEEDS) as BtSpeed[]).map((k) => ({ value: k, label: BT_SPEEDS[k] }))} />}
        {p.kind === 'serial' && <Select label="Vitesse du port" value={String(p.baud ?? 9600)} onChange={(e) => set({ baud: Number(e.target.value) })} options={[9600, 19200, 38400, 115200].map((b) => ({ value: String(b), label: `${b} bauds` }))} />}
        <MarginFields p={p} set={set} />
        <Toggle checked={p.logo} onChange={(v) => set({ logo: v })} label="Imprimer le logo en haut du ticket" />
        {direct && <Toggle checked={p.cut} onChange={(v) => set({ cut: v })} label="Couper le papier à la fin (si l’imprimante a un massicot)" />}
        <div className="row-end">
          {direct && p.ref && <button type="button" className="btn btn-ghost" onClick={() => printCharsetProbe(p).then(() => toast('Ticket « Test des accents » envoyé'), fail)}>Test des accents</button>}
          {(!direct || p.ref) && <button type="button" className="btn btn-ghost" onClick={() => printOn(p, testDoc(company, p.name || 'Imprimante')).catch(fail)}>Page de test</button>}
          {printer && <button type="button" className="btn btn-ghost danger" onClick={async () => { await deletePrinter(printer.id); toast('Imprimante retirée de cet appareil'); onClose(); }}><Icon name="trash" /> Supprimer</button>}
          <button className="btn btn-primary">Enregistrer</button>
        </div>
      </form>
    </Sheet>
  );
}

/** Marges du ticket (reprises de TSENA-1) : haut, bas, gauche, droite, avec la largeur de texte qui reste. */
function MarginFields({ p, set }: { p: Printer; set: (patch: Partial<Printer>) => void }) {
  const m = marginsOf(p);
  const opts = (vals: number[]) => vals.map((n) => ({ value: String(n), label: n === 0 ? 'Aucune' : n < 10 ? `${n.toLocaleString('fr-FR')} mm` : `${(n / 10).toLocaleString('fr-FR')} cm` }));
  const upd = (k: keyof Margins, v: string) => set({ margins: { ...m, [k]: Number(v) } });
  const mc = marginChars(colsOf(p.paper), m);
  return (
    <div className="stack-s" data-testid="margins">
      <strong>Marges du ticket</strong>
      <div className="grid2">
        <Select label="Haut" value={String(m.top)} onChange={(e) => upd('top', e.target.value)} options={opts([0, 5, 10, 15, 20, 25, 30])} />
        <Select label="Bas (pour déchirer sans couper)" value={String(m.bottom)} onChange={(e) => upd('bottom', e.target.value)} options={opts([10, 15, 20, 25, 30, 40])} />
        <Select label="Gauche" value={String(m.left)} onChange={(e) => upd('left', e.target.value)} options={opts([0, 1.5, 3, 5, 10, 15, 20])} />
        <Select label="Droite" value={String(m.right)} onChange={(e) => upd('right', e.target.value)} options={opts([0, 1.5, 3, 5, 10, 15, 20])} />
      </div>
      <p className="small muted" data-testid="margin-width">Largeur du texte : <strong>{mc.usable} caractères</strong> par ligne.{mc.reduced ? ` Marges gauche/droite réduites automatiquement pour garder au moins ${p.paper === '80' ? 30 : 20} caractères.` : ''}</p>
    </div>
  );
}

const isOnline = (s: PrintStation) => !!s.lastSeen && Date.now() - new Date(s.lastSeen).getTime() < 3 * 60_000;
const STATUS: Record<PrintJob['status'], [string, 'ok' | 'err' | 'warn']> = { done: ['Imprimé', 'ok'], error: ['Erreur', 'err'], pending: ['En attente', 'warn'] };

/** Poste d'impression partagé (repris de TSENA-1) : l'appareil relié à l'imprimante imprime les tickets des autres. */
function StationCard() {
  const can = useCan();
  const printers = usePrinters();
  const stations = useTable<PrintStation>('printStations');
  const jobs = useTable<PrintJob>('printJobs');
  const mine = useMeta<{ stationId: string; printerId: string } | null>('myStation', null);
  const cloud = useMeta('cloud', null);
  const wake = useWakeState();
  const wakeOn = useMeta<boolean>('stationWakeLock', true);
  const [form, setForm] = useState(false);
  const myStation = stations.find((x) => x.id === mine?.stationId);
  const recent = [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  const stuck = jobs.filter((j) => j.status !== 'done');
  return (
    <Card title="Poste d’impression partagé" icon="cloud">
      <p className="small muted">Un appareil relié à l’imprimante (l’ordinateur de la caisse ou un téléphone Android avec Chrome) devient « poste d’impression ». Les autres appareils, iPhone compris, y impriment en choisissant son nom dans « Imprimer ». Les tickets passent par le cloud : le poste reste allumé, connecté, avec RESTO-1 ouvert.</p>
      {!cloud && !getCloud() && <Notice>Reliez d’abord le cloud (onglet « Cloud et synchronisation ») pour utiliser un poste partagé.</Notice>}
      {myStation ? (
        <div className="stack-s" data-testid="my-station">
          <Notice kind="ok"><b>Cet appareil est le poste « {myStation.name} ».</b> Il imprime sur « {myStation.printerName} » les tickets envoyés par les autres.</Notice>
          <Toggle checked={wakeOn !== false} onChange={(v) => setMeta('stationWakeLock', v)} label="Garder l’écran allumé tant que RESTO-1 est ouvert (conseillé)" hint={wake === 'on' ? 'Écran maintenu allumé.' : wake === 'unsupported' ? 'Ce navigateur ne peut pas garder l’écran allumé : réglez la mise en veille sur 30 min ou « Jamais ».' : undefined} />
          <div className="row-wrap">
            <button className="btn btn-ghost" onClick={() => setForm(true)}>Modifier</button>
            <button className="btn btn-ghost" onClick={async () => { await stopStation(); toast('Cet appareil n’est plus un poste d’impression'); }}>Arrêter le poste</button>
          </div>
        </div>
      ) : (
        <div><button className="btn btn-ghost" data-testid="make-station" disabled={!getCloud()} onClick={() => setForm(true)}><Icon name="cloud" /> Faire de cet appareil un poste d’impression</button></div>
      )}
      {stations.length > 0 && (
        <div className="list" data-testid="station-list">
          {stations.map((x) => (
            <div key={x.id} className="list-item static">
              <div className="li-main"><div className="li-title">{x.name}{x.id === mine?.stationId ? ' (cet appareil)' : ''} <Badge kind={isOnline(x) ? 'ok' : 'muted'}>{isOnline(x) ? 'En ligne' : 'Hors ligne'}</Badge></div>
                <div className="li-sub">{x.printerName || '—'}{x.lastSeen ? ` · vu le ${frDateTime(x.lastSeen)}` : ''}{x.alert ? ' · imprimante à reconnecter sur le poste' : ''}</div></div>
              {can(perm('company', 'edit')) && x.id !== mine?.stationId && <button className="btn btn-ghost btn-sm" onClick={async () => { await remove('printStations', x.id); toast('Poste retiré'); }}>Retirer</button>}
            </div>
          ))}
        </div>
      )}
      {recent.length > 0 && (
        <details open data-testid="station-jobs">
          <summary className="small"><b>Dernières impressions envoyées aux postes</b></summary>
          <div className="list">
            {recent.map((j) => (
              <div key={j.id} className="list-item static">
                <div className="li-main"><div className="li-title">{j.doc?.title} <Badge kind={STATUS[j.status][1]}>{STATUS[j.status][0]}</Badge></div>
                  <div className="li-sub">{frDateTime(j.createdAt)} · {j.byName || ''} → {stations.find((x) => x.id === j.stationId)?.name || 'poste retiré'}{j.error ? ` · ${j.error}` : ''}</div></div>
                {j.status !== 'done'
                  ? <button className="btn btn-ghost btn-sm" onClick={async () => { await retryJob(j); toast('Ticket relancé sur le poste'); }}>Réessayer</button>
                  : <button className="btn btn-ghost btn-sm" onClick={() => reprintJob(j).then((m) => toast(m), fail)}>Réimprimer</button>}
                {j.status !== 'done' && <button className="btn btn-ghost btn-sm" onClick={async () => { await cancelJobs([j.id]); toast(j.status === 'pending' ? 'Ticket annulé : il ne sortira pas' : 'Effacé'); }}>{j.status === 'pending' ? 'Annuler' : 'Effacer'}</button>}
              </div>
            ))}
          </div>
          {stuck.length > 0 && <button className="btn btn-ghost btn-sm" onClick={async () => { await cancelJobs(stuck.map((j) => j.id)); toast(`${stuck.length} ticket(s) effacé(s)`); }}>Effacer les tickets en attente et en erreur ({stuck.length})</button>}
        </details>
      )}
      {form && <StationForm current={myStation} printers={printers} onClose={() => setForm(false)} />}
    </Card>
  );
}

function StationForm({ current, printers, onClose }: { current?: PrintStation; printers: Printer[]; onClose: () => void }) {
  const usable = [...printers, SYSTEM_PRINTER];
  const mine = useMeta<{ stationId: string; printerId: string } | null>('myStation', null);
  const [name, setName] = useState(current?.name ?? 'Caisse');
  const [pid, setPid] = useState(mine?.printerId ?? usable[0].id);
  return (
    <Sheet title="Poste d’impression" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return toast('Donnez un nom au poste.', 'error'); try { await makeStation(name.trim(), pid); toast(`Cet appareil est le poste « ${name.trim()} »`); onClose(); } catch (er) { fail(er); } }}>
        <TextInput label="Nom du poste" hint="Le nom que les autres appareils choisiront, ex. « Caisse »." value={name} onChange={(e) => setName(e.target.value)} required />
        <Select label="Imprimante du poste" value={pid} onChange={(e) => setPid(e.target.value)} options={usable.map((p) => ({ value: p.id, label: p.name }))} />
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary">Enregistrer</button></div>
      </form>
    </Sheet>
  );
}

/** Historique des impressions de cet appareil : réimpression en un clic (mention « RÉIMPRESSION »). */
function PrintHistory() {
  const log = usePrintLog();
  if (!log.length) return null;
  return (
    <Card title="Historique des impressions de cet appareil" icon="clock">
      <div className="list" data-testid="print-history">
        {log.slice(0, 10).map((e) => (
          <div key={e.id} className="list-item static">
            <div className="li-main"><div className="li-title">{e.title}</div><div className="li-sub">{frDateTime(e.at)} · {e.targetName}{e.by ? ` · ${e.by}` : ''}{e.copies > 1 ? ` · ${e.copies} exemplaires` : ''}</div></div>
            <button className="btn btn-ghost btn-sm" onClick={() => reprintLog(e).then((m) => toast(m), fail)}>Réimprimer</button>
          </div>
        ))}
      </div>
    </Card>
  );
}

/**
 * Lettre de cet appareil devant les numéros de ticket (T-245 tablette, P-245 téléphone) : deux appareils n'impriment
 * jamais le même numéro, même hors connexion. Proposée automatiquement, libre parmi les appareils reliés au cloud.
 */
export function DeviceCodeCard() {
  const can = useCan();
  const me = useMeta<string>('deviceId', '');
  const saved = useMeta<string>('deviceCode', '');
  const name = useMeta<string>('deviceName', '');
  const devices = useTable<{ id: string; name?: string; code?: string; createdAt: string; updatedAt: string }>('devices');
  const sales = useTable<Sale>('sales');
  const used = usedDeviceCodes(me, devices, sales);
  const current = saved || deviceCode();
  const [code, setCode] = useState(current);
  const editable = can(perm('company', 'edit'));
  const v = code.trim().toUpperCase();
  const dupOf = used.get(v);
  const curDup = used.get(current);
  const others = [...used.entries()].filter(([c]) => c !== v);
  const submit = async () => {
    const err = checkDeviceCode(v);
    if (err) return toast(err, 'error');
    if (dupOf) return toast(`La lettre ${v} est déjà utilisée par « ${dupOf} ». Choisissez-en une autre.`, 'error');
    await setMeta('deviceCode', v);
    toast(`Lettre enregistrée : les prochains tickets de cet appareil seront ${v}-1, ${v}-2…`);
  };
  return (
    <Card title="Lettre des tickets de cet appareil" icon="receipt">
      <div data-testid="device-code-card" className="stack">
        <p className="small muted">Chaque appareil qui prend des commandes a sa lettre, imprimée devant le numéro : <strong>T-245</strong> pour la tablette, <strong>P-245</strong> pour le téléphone. Ainsi deux tickets n’ont jamais le même numéro, même sans Internet. Les tickets déjà imprimés gardent leur numéro.</p>
        <p>Tickets de cet appareil : <strong data-testid="device-code-current" className="code-big">{current}-…</strong>{!saved && <span className="small muted"> (proposée automatiquement, fixée à la première vente)</span>}</p>
        {curDup && <Notice kind="warn"><span data-testid="device-code-dup">La lettre <strong>{current}</strong> est aussi utilisée par « {curDup} ». Donnez une autre lettre à l’un des deux appareils pour ne pas avoir deux tickets {current}-245.</span></Notice>}
        {editable ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ width: 140 }}><TextInput label="Lettre (1 ou 2 caractères)" value={code} maxLength={2} autoComplete="off" autoCapitalize="characters" data-testid="device-code-input"
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2))} /></div>
              <button className="btn btn-primary" data-testid="device-code-save" disabled={!v || v === saved}>Utiliser cette lettre</button>
              <button type="button" className="btn btn-ghost" data-testid="device-code-propose" onClick={() => setCode(proposeDeviceCode(name, used))}>Proposer une lettre libre</button>
            </div>
            {v && v !== current && dupOf && <Notice kind="warn"><span data-testid="device-code-dup-input">La lettre {v} est déjà utilisée par « {dupOf} ».</span></Notice>}
          </form>
        ) : <p className="small muted">Seul un responsable (droit « Société : modifier ») peut changer la lettre.</p>}
        <p className="small muted" data-testid="device-code-others">{others.length ? <>Déjà prises par les autres appareils : {others.map(([c, n]) => `${c} (${n})`).join(', ')}.</> : 'Aucune autre lettre connue pour l’instant (les autres appareils apparaissent après leur synchronisation).'}{!getCloud() && ' Cet appareil n’est pas relié au cloud : la vérification ne voit que ses propres données.'}</p>
      </div>
    </Card>
  );
}
