// Paramètres → Imprimantes : imprimantes à tickets de cet appareil (reprises de TSENA-1).
// Gardées sur l'appareil : chaque tablette, téléphone ou ordinateur a les siennes.
import { useState } from 'react';
import { newId, setMeta, useMeta } from '../lib/db';
import { useCompany } from '../lib/settings';
import {
  BT_SPEEDS, CHARSETS, KINDS, PAPERS, SYSTEM_PRINTER, deletePrinter, pairBluetooth, pairSerial, pairUsb, printCharsetProbe, printOn, savePrinter, support, testDoc, usePrinters,
  type BtSpeed, type Charset, type Paper, type Printer, type PrinterKind,
} from '../lib/print';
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
                <div className="li-sub">{KINDS[p.kind]} · {PAPERS[p.paper]}{p.deviceName ? ` · ${p.deviceName}` : ''}{p.kind !== 'system' && !p.ref ? ' · pas encore appairée' : ''}</div></div>
              <button className="btn btn-ghost btn-sm" onClick={() => test(p)}>Test</button>
              {def !== p.id && <button className="btn btn-ghost btn-sm" onClick={() => setMeta('printDefault', p.id)}>Par défaut</button>}
              <button className="btn btn-ghost btn-sm" onClick={() => setEdit(p)}>Modifier</button>
            </div>
          ))}
          <div className="list-item static">
            <div className="li-main"><div className="li-title">{SYSTEM_PRINTER.name} {(def === SYSTEM_PRINTER.id || (!def && !printers.length)) && <Badge kind="brand">Par défaut</Badge>}</div>
              <div className="li-sub">Toujours disponible · papier selon « Ticket et impression » ({company.ticket.paper} mm)</div></div>
            {def !== SYSTEM_PRINTER.id && <button className="btn btn-ghost btn-sm" onClick={() => setMeta('printDefault', SYSTEM_PRINTER.id)}>Par défaut</button>}
          </div>
        </div>
      </Card>
      <Card title="À chaque vente" icon="receipt">
        <Toggle label="Imprimer le ticket automatiquement après chaque vente" checked={!!auto} onChange={(v) => setMeta('printAuto', v)}
          hint="Sur l’imprimante par défaut de cet appareil. Sinon, un bouton « Imprimer le ticket » s’affiche après chaque vente." />
      </Card>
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
