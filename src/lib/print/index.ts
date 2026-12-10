// Imprimantes de cet appareil (gardées sur l'appareil, comme dans TSENA-1) : Bluetooth, USB, port série,
// fenêtre d'impression du système, ou image à partager.
import { getMeta, setMeta, useMeta } from '../db';
import { company } from '../settings';
import { colsOf, defaultMargins, type Margins, type Paper, type PrintDoc } from './doc';
import { charsetProbe, encodeDoc, type Charset } from './escpos';
import { disconnectRaw, shareImage, systemPrint, writeRaw, type BtSpeed } from './devices';

export * from './doc';
export { CHARSETS, type Charset } from './escpos';
export { BT_SPEEDS, linkState, onLinkChange, support, pairBluetooth, pairUsb, pairSerial, docHtml, type BtSpeed, type LinkState } from './devices';

export type PrinterKind = 'system' | 'bluetooth' | 'usb' | 'serial';
export const KINDS: Record<PrinterKind, string> = {
  bluetooth: 'Bluetooth (direct)',
  usb: 'USB (direct)',
  serial: 'Port série / Bluetooth appairé',
  system: 'Fenêtre d’impression de l’appareil',
};
export interface Printer {
  id: string; name: string; kind: PrinterKind; paper: Paper; charset: Charset; logo: boolean; cut: boolean;
  ref?: string; deviceName?: string; baud?: number; btSpeed?: BtSpeed; margins?: Margins;
}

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
  await setMeta('printers', getPrinters().filter((x) => x.id !== id));
  if (getMeta('printDefault', '') === id) await setMeta('printDefault', '');
}

export interface Target { id: string; label: string; detail: string; kind: 'printer' | 'share' }
export function useTargets(): Target[] {
  const printers = usePrinters();
  const t: Target[] = printers.map((p) => ({ id: p.id, label: p.name, detail: `${KINDS[p.kind]} · ${p.paper === 'a4' ? 'A4' : p.paper + ' mm'}`, kind: 'printer' }));
  t.push({ id: SYSTEM_PRINTER.id, label: SYSTEM_PRINTER.name, detail: 'Imprimantes installées sur l’ordinateur, AirPrint, PDF…', kind: 'printer' });
  t.push({ id: SHARE_TARGET, label: 'Partager en image', detail: 'WhatsApp, Messenger, enregistrer dans les photos…', kind: 'share' });
  return t;
}

/** Le papier de la fenêtre d'impression suit le réglage « Ticket » des paramètres. */
export const findPrinter = (id: string): Printer | undefined =>
  id === SYSTEM_PRINTER.id ? { ...SYSTEM_PRINTER, paper: String(company().ticket.paper) as Paper, logo: company().ticket.showLogo } : getPrinters().find((p) => p.id === id);
export const marginsOf = (p?: Pick<Printer, 'margins' | 'paper'>): Margins => ({ ...defaultMargins(p?.paper ?? '58'), ...(p?.margins ?? {}) });

export async function printOn(p: Printer, doc: PrintDoc, copies = 1) {
  const logo = p.logo ? company().logo ?? '' : null;
  if (p.kind === 'system') return systemPrint(doc, p.paper, logo, copies, marginsOf(p));
  if (!p.ref) throw new Error(`L’imprimante « ${p.name} » n’est pas encore appairée : Paramètres → Imprimantes.`);
  const data = await encodeDoc(doc, { cols: colsOf(p.paper), charset: p.charset, cut: p.cut, logo, copies, margins: marginsOf(p) });
  await writeRaw(p.kind, p.ref, data, p.baud, p.deviceName, p.btSpeed);
}

export async function printCharsetProbe(p: Printer) {
  if (p.kind === 'system') throw new Error('Le test des accents ne concerne que les imprimantes Bluetooth, USB ou port série.');
  if (!p.ref) throw new Error('Cherchez d’abord l’imprimante.');
  await writeRaw(p.kind, p.ref, charsetProbe(), p.baud, p.deviceName, p.btSpeed);
}

/** Imprime vers un choix (imprimante ou image). Renvoie un message pour l'utilisateur. */
export async function printTo(targetId: string, doc: PrintDoc, copies = 1): Promise<string> {
  await setMeta('printDefault', targetId);
  if (targetId === SHARE_TARGET) { await shareImage(doc, String(company().ticket.paper) as Paper, company().logo ?? ''); return 'Image prête'; }
  const p = findPrinter(targetId);
  if (!p) throw new Error('Imprimante introuvable sur cet appareil.');
  await printOn(p, doc, copies);
  return p.kind === 'system' ? 'Fenêtre d’impression ouverte' : `Imprimé sur « ${p.name} »`;
}

/** Choix habituel de l'appareil (ticket automatique après une vente). */
export function defaultTarget(): string {
  const d = getMeta<string>('printDefault', '');
  if (d === SYSTEM_PRINTER.id || d === SHARE_TARGET) return d;
  if (getPrinters().some((p) => p.id === d)) return d;
  return getPrinters()[0]?.id ?? SYSTEM_PRINTER.id;
}
