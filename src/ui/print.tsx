// Fenêtre « Imprimer » (reprise de TSENA-1) : aperçu du ticket, choix de l'imprimante, nombre d'exemplaires.
import { useMemo, useState } from 'react';
import { useCompany } from '../lib/settings';
import { useMeta } from '../lib/db';
import { defaultTarget, docHtml, findPrinter, marginsOf, printTo, useTargets, type PrintDoc } from '../lib/print';
import { Sheet, toast } from './kit';
import { Icon } from './icons';

export interface DocChoice { key: string; label: string; build: () => PrintDoc }

export function TicketView({ doc, paper }: { doc: PrintDoc; paper: '58' | '80' }) {
  const c = useCompany();
  const html = useMemo(() => docHtml(doc, paper, c.ticket.showLogo ? c.logo ?? '' : null, { top: 0, bottom: 0, left: paper === '80' ? 3 : 3, right: 1.5 }), [doc, paper, c.logo, c.ticket.showLogo]);
  return <div className="ticket-preview" aria-label="Aperçu du ticket"><div className={`ticket paper-${paper}`} dangerouslySetInnerHTML={{ __html: html }} /></div>;
}

export function PrintDialog({ docs, onClose, title = 'Imprimer' }: { docs: DocChoice[]; onClose: () => void; title?: string }) {
  const company = useCompany();
  const targets = useTargets();
  useMeta('printDefault', '');
  const [docKey, setDocKey] = useState(docs[0].key);
  const [target, setTarget] = useState(() => { const d = defaultTarget(); return targets.some((t) => t.id === d) ? d : targets[0]?.id; });
  const [copies, setCopies] = useState(Math.max(1, company.ticket.copies || 1));
  const [busy, setBusy] = useState(false);
  const choice = docs.find((d) => d.key === docKey) ?? docs[0];
  const doc = useMemo(() => choice.build(), [choice]);
  const printer = findPrinter(target);
  const paper = printer?.paper === '58' ? '58' : '80';
  const html = useMemo(() => docHtml(doc, paper, printer && !printer.logo ? null : company.logo ?? '', marginsOf(printer)), [doc, paper, printer, company.logo]);
  const t = targets.find((x) => x.id === target);

  async function go() {
    setBusy(true);
    try { toast(await printTo(target, doc, copies)); onClose(); }
    catch (e: any) { if (e?.name !== 'NotFoundError' && e?.name !== 'AbortError') toast(e?.message ?? String(e), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <Sheet title={title} onClose={onClose} wide>
      <div className="print-dialog">
        <div className="stack">
          {docs.length > 1 && (
            <div className="segmented" role="group" aria-label="Document">
              {docs.map((d) => <button key={d.key} type="button" aria-pressed={d.key === docKey} className={d.key === docKey ? 'on' : ''} onClick={() => setDocKey(d.key)}>{d.label}</button>)}
            </div>
          )}
          <strong>Imprimante</strong>
          <div className="choice-list" role="radiogroup" aria-label="Imprimante">
            {targets.map((x) => (
              <label key={x.id} className={`choice ${x.id === target ? 'is-on' : ''}`}>
                <input type="radio" name="printer" checked={x.id === target} onChange={() => setTarget(x.id)} />
                <Icon name={x.kind === 'share' ? 'upload' : 'printer'} />
                <span className="choice-text"><strong>{x.label}</strong><span className="small muted">{x.detail}</span></span>
              </label>
            ))}
          </div>
          <a className="link small" href="#/parametres" onClick={() => { sessionStorage.setItem('settingsTab', 'printers'); onClose(); }}>Ajouter ou régler une imprimante</a>
          {t?.kind !== 'share' && (
            <div className="row qty-row">
              <span>Exemplaires</span>
              <button type="button" className="icon-btn" aria-label="Moins d’exemplaires" disabled={copies <= 1} onClick={() => setCopies(Math.max(1, copies - 1))}>−</button>
              <strong className="num">{copies}</strong>
              <button type="button" className="icon-btn" aria-label="Plus d’exemplaires" onClick={() => setCopies(Math.min(5, copies + 1))}>+</button>
            </div>
          )}
          {printer?.kind === 'system' && <p className="small muted">La fenêtre d’impression de l’appareil va s’ouvrir : choisissez-y votre imprimante. Pour un ticket, réglez les marges sur « Aucune ».</p>}
          <button className="btn btn-primary" disabled={busy || !target} onClick={go}><Icon name={t?.kind === 'share' ? 'upload' : 'printer'} /> {t?.kind === 'share' ? 'Partager' : copies > 1 ? `Imprimer ${copies} exemplaires` : 'Imprimer'}</button>
        </div>
        <div className="ticket-preview" aria-label="Aperçu">
          <div className={`ticket paper-${paper}`} dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      </div>
    </Sheet>
  );
}
