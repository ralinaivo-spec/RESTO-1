// Envoi du rapport du jour au patron par WhatsApp, juste après la clôture de caisse (ou plus tard : « Renvoyer »).
// WhatsApp n'autorise pas l'envoi automatique : le message s'ouvre déjà rédigé, il reste à appuyer sur Envoyer.
import { Fragment, useMemo } from 'react';
import { audit } from '../lib/auth';
import type { CashData } from '../lib/cash';
import { can as canUser, useCan, useCurrentUser, type User } from '../lib/auth';
import { useTable } from '../lib/db';
import type { Expense } from '../lib/expenses';
import { cashViewOf, noteWeekReportSent } from '../lib/cash';
import { buildDayReport, dayReportPdf, dayReportText, fmtWa, gapText, waLink, waNumber } from '../lib/dayReport';
import { daySummary } from '../lib/cash';
import type { LoginLog } from '../lib/auth';
import { money } from '../lib/format';
import type { ReportData } from '../lib/reports';
import { buildWeekReport } from '../lib/weekReport';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Notice, Sheet, toast } from '../ui/kit';

const fr = (d: string) => d.split('-').reverse().join('/');
/** Téléphone ou tablette : on ouvre directement l'application WhatsApp (fonctionne aussi sans réseau). */
export const isMobileDevice = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

/** Aperçu du message comme dans WhatsApp (*gras*, _italique_). */
function WaText({ text }: { text: string }) {
  return (
    <div className="wa-bubble" data-testid="wa-text">
      {text.split('\n').map((l, i) => (
        <Fragment key={i}>{l === '' ? <br /> : <div>{l.split(/(\*[^*]+\*|_[^_]+_)/).map((p, k) => p.startsWith('*') && p.endsWith('*') && p.length > 2 ? <strong key={k}>{p.slice(1, -1)}</strong> : p.startsWith('_') && p.endsWith('_') && p.length > 2 ? <em key={k}>{p.slice(1, -1)}</em> : p)}</div>}</Fragment>
      ))}
    </div>
  );
}

/** Saisie faite par l'administration (droit « voir toutes les dépenses ») : séparée des achats de la Gérante dans les rapports (1.8.2). */
export function useAdminEntry() {
  const users = useTable<User>('users'); const roles = useTable('roles');
  return useMemo(() => {
    const adm = users.filter((u) => canUser(u, 'expenses.all'));
    const ids = new Set(adm.map((u) => u.id)), names = new Set(adm.map((u) => u.fullName));
    return (e: Pick<Expense, 'byId' | 'byName'>) => (e.byId ? ids.has(e.byId) : !!e.byName && names.has(e.byName));
  }, [users, roles]);
}

/** Total général des dépenses (1.8.9) : réservé à qui voit déjà toutes les dépenses, charges du mois comprises (pas la Gérante). */
export function useSeesAllExpenses() {
  const can = useCan();
  return can('expenses.all') && can('expenses.monthly');
}

export function SendReportSheet({ date, data, justClosed, onClose }: { date: string; data: ReportData & CashData; justClosed?: boolean; onClose: () => void }) {
  const c = useCompany();
  const num = waNumber(c.bossWhatsapp);
  const can = useCan();
  // Le rapport suit les droits de la personne qui l'envoie (Gérante : sans versements, apports ni détail des charges du mois).
  const view = cashViewOf(can, useCurrentUser());
  const isAdminEntry = useAdminEntry();
  const logins = useTable<LoginLog>('logins'); const users = useTable<User>('users'); const devices = useTable<{ id: string; code?: string; createdAt: string; updatedAt: string }>('devices');
  const r = useMemo(() => buildDayReport(date, data, c.name, c.currency, { view, isAdminEntry, profit: can('reports.view'), hours: { logins, users, devices } }), [date, data, c.name, c.currency, view.monthly, view.payouts, view.contributions, view.all, view.meId, can('reports.view'), isAdminEntry, logins, users, devices]);
  const s = useMemo(() => daySummary(date, data), [date, data]);
  const closeNote = data.closings.find((x) => x.date === date)?.note?.trim();
  const text = dayReportText(r, c.currency);
  const mobile = isMobileDevice();
  const file = `rapport-du-jour-${date}.pdf`;
  const pdf = () => new File([dayReportPdf(r, c.currency) as BlobPart], file, { type: 'application/pdf' });
  const canShare = typeof navigator.share === 'function';
  const canShareFile = canShare && (() => { try { return !!navigator.canShare?.({ files: [pdf()] }); } catch { return false; } })();
  const note = (how: string) => audit('report.whatsapp', `Rapport du jour du ${fr(date)} ${how}`, 'low').catch(() => {});
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
    toast('Texte copié : collez-le dans WhatsApp');
    note('copié (à coller dans WhatsApp)');
  };
  const share = async (withPdf: boolean) => {
    try {
      await navigator.share(withPdf ? { title: r.title, text, files: [pdf()] } : { title: r.title, text });
      note(withPdf ? 'partagé avec le PDF A4' : 'partagé');
    } catch (e: any) { if (e?.name !== 'AbortError') toast('Partage impossible sur cet appareil : utilisez « Copier le texte ».', 'error'); }
  };
  const download = () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(pdf()); a.download = file; document.body.appendChild(a); a.click(); a.remove();
    note('PDF A4 téléchargé');
  };
  return (
    <Sheet title={justClosed ? `Caisse du ${fr(date)} clôturée` : `Rapport du ${fr(date)} pour le patron`} onClose={onClose}>
      <div className="stack send-report" data-testid="send-report">
        {justClosed && <Notice kind="ok"><span>Clôture enregistrée. Envoyez maintenant le rapport du jour au patron.</span></Notice>}
        {justClosed && s.counted != null && (
          <dl className="dl close-result" data-testid="close-result">
            <div><dt>Ventes encaissées</dt><dd>{money(s.sales, c.currency)}</dd></div>
            <div><dt>Solde théorique</dt><dd data-testid="result-expected">{money(s.theoretical, c.currency)}</dd></div>
            <div><dt>Argent compté</dt><dd>{money(s.counted, c.currency)}</dd></div>
            <div className={s.gap ? 'is-bad' : 'is-ok'}><dt>Écart</dt><dd data-testid="result-gap"><strong>{gapText(s.gap ?? 0, c.currency)}</strong></dd></div>
            <div><dt>Remarque</dt><dd>{closeNote || 'aucune'}</dd></div>
          </dl>
        )}
        {!num && <Notice kind="error"><span data-testid="wa-no-number">Le numéro WhatsApp du patron n’est pas renseigné.{' '}<a className="link inline" href="#/parametres/societe" onClick={onClose}>Le saisir dans Paramètres › Société</a>. En attendant, vous pouvez copier le texte ou le partager.</span></Notice>}
        {num ? (
          <a className="btn btn-primary btn-wa btn-lg" data-testid="wa-send" href={waLink(num, text, mobile)} target={mobile ? undefined : '_blank'} rel="noreferrer" onClick={() => note(`envoyé sur WhatsApp au patron (${fmtWa(num)})`)}>
            <Icon name="send" /> Envoyer le rapport au patron sur WhatsApp
          </a>
        ) : null}
        {num && <div className="small muted wa-alt">Au patron : <strong data-testid="wa-number">{fmtWa(num)}</strong> ·{' '}
          {mobile ? <a className="link inline" data-testid="wa-web" href={waLink(num, text, false)} target="_blank" rel="noreferrer" onClick={() => note(`envoyé sur WhatsApp Web au patron (${fmtWa(num)})`)}>ouvrir avec WhatsApp Web</a>
            : <a className="link inline" data-testid="wa-desktop" href={waLink(num, text, true)} onClick={() => note(`envoyé sur WhatsApp Desktop au patron (${fmtWa(num)})`)}>ouvrir avec l’application WhatsApp de l’ordinateur</a>}</div>}
        <p className="small muted" data-testid="wa-help">WhatsApp ne permet pas l’envoi automatique : le message s’ouvre <strong>déjà rédigé</strong>, il suffit d’appuyer sur <strong>Envoyer</strong>. Sans réseau, WhatsApp garde le message et l’envoie au retour de la connexion.</p>
        <WaText text={text} />
        <div className="row-wrap">
          <button type="button" className="btn btn-ghost" data-testid="wa-copy" onClick={copy}><Icon name="list" /> Copier le texte</button>
          {canShare && <button type="button" className="btn btn-ghost" data-testid="wa-share" onClick={() => share(false)}><Icon name="share" /> Partager</button>}
          {canShareFile && <button type="button" className="btn btn-ghost" data-testid="wa-share-pdf" onClick={() => share(true)}><Icon name="share" /> Partager avec le PDF A4</button>}
          <button type="button" className="btn btn-ghost" data-testid="wa-pdf" onClick={download}><Icon name="download" /> PDF A4</button>
        </div>
        {!canShare && <p className="small muted">« Partager » (feuille de partage du téléphone) n’est pas disponible sur cet appareil : utilisez « Copier le texte » ou le PDF.</p>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Fermer</button></div>
      </div>
    </Sheet>
  );
}

/** Rapport de la semaine au patron (Versements, 1.7.4) : s'ouvre après chaque versement, ou par le bouton de la page. */
export function WeekReportSheet({ date, data, justPaid, onClose }: { date: string; data: CashData; justPaid?: boolean; onClose: () => void }) {
  const c = useCompany();
  const num = waNumber(c.bossWhatsapp);
  const isAdminEntry = useAdminEntry();
  const withTotal = useSeesAllExpenses();
  const r = useMemo(() => buildWeekReport(date, data, c.name, c.currency, undefined, isAdminEntry, withTotal), [date, data, c.name, c.currency, isAdminEntry, withTotal]);
  const text = r.text;
  const mobile = isMobileDevice();
  const week = `du ${fr(r.from)} au ${fr(r.to)}`;
  const note = (how: string) => { audit('report.week.whatsapp', `Rapport de la semaine ${week} ${how}`, 'low').catch(() => {}); noteWeekReportSent(r.from).catch(() => {}); };
  const canShare = typeof navigator.share === 'function';
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
    toast('Texte copié : collez-le dans WhatsApp');
    note('copié (à coller dans WhatsApp)');
  };
  const share = async () => {
    try { await navigator.share({ title: `Rapport de la semaine ${week}`, text }); note('partagé'); }
    catch (e: any) { if (e?.name !== 'AbortError') toast('Partage impossible sur cet appareil : utilisez « Copier le texte ».', 'error'); }
  };
  return (
    <Sheet title={`Rapport de la semaine ${week}`} onClose={onClose}>
      <div className="stack send-report" data-testid="week-report">
        {justPaid && <Notice kind="ok"><span>Versement enregistré. Envoyez maintenant le rapport de la semaine au patron.</span></Notice>}
        {!num && <Notice kind="error"><span data-testid="wa-no-number">Le numéro WhatsApp du patron n’est pas renseigné.{' '}<a className="link inline" href="#/parametres/societe" onClick={onClose}>Le saisir dans Paramètres › Société</a>. En attendant, vous pouvez copier le texte ou le partager.</span></Notice>}
        {num ? (
          <a className="btn btn-primary btn-wa btn-lg" data-testid="wa-send" href={waLink(num, text, mobile)} target={mobile ? undefined : '_blank'} rel="noreferrer" onClick={() => note(`envoyé sur WhatsApp au patron (${fmtWa(num)})`)}>
            <Icon name="send" /> Envoyer le rapport de la semaine au patron sur WhatsApp
          </a>
        ) : null}
        {num && <div className="small muted wa-alt">Au patron : <strong data-testid="wa-number">{fmtWa(num)}</strong> ·{' '}
          {mobile ? <a className="link inline" data-testid="wa-web" href={waLink(num, text, false)} target="_blank" rel="noreferrer" onClick={() => note(`envoyé sur WhatsApp Web au patron (${fmtWa(num)})`)}>ouvrir avec WhatsApp Web</a>
            : <a className="link inline" data-testid="wa-desktop" href={waLink(num, text, true)} onClick={() => note(`envoyé sur WhatsApp Desktop au patron (${fmtWa(num)})`)}>ouvrir avec l’application WhatsApp de l’ordinateur</a>}</div>}
        <p className="small muted">WhatsApp ne permet pas l’envoi automatique : le message s’ouvre <strong>déjà rédigé</strong>, il suffit d’appuyer sur <strong>Envoyer</strong>.</p>
        <WaText text={text} />
        <div className="row-wrap">
          <button type="button" className="btn btn-ghost" data-testid="wa-copy" onClick={copy}><Icon name="list" /> Copier le texte</button>
          {canShare && <button type="button" className="btn btn-ghost" data-testid="wa-share" onClick={share}><Icon name="share" /> Partager</button>}
        </div>
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Fermer</button></div>
      </div>
    </Sheet>
  );
}
