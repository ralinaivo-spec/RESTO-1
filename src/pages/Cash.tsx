// Caisse du jour (solde théorique, argent compté, écart, clôture, réouverture) et versements hebdomadaires.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useCan, useCurrentUser } from '../lib/auth';
import { useTable } from '../lib/db';
import { frDate, frDateTime, money, ymd } from '../lib/format';
import { toCsv } from '../lib/csv';
import { addDays, mondayOf } from '../lib/period';
import { perm } from '../lib/permissions';
import { payoutReceiptDoc, summaryDoc } from '../lib/print';
import { blindDetail, noteRecount, recountsOf } from '../lib/cash';
import { dayHours, hoursLines } from '../lib/dayHours';
import type { LoginLog, User } from '../lib/auth';
import { addContribution, addPayout, cancelContribution, cancelPayout, cashDetail, cashLines, cashViewOf, type Contribution, type ContributionInput, closeDay, type CashDetailKind, daySummary, openingOf, reopenDay, noteOpeningReset, fixCarriedOpenings, setOpening, weekDays, weekReconcile, weekSummary, type WeekDay, lockBlocker, movePayoutWeek, payWeek, relockWeek, reopenWeek, weekPayState, type Closing, type Payout, type PayoutInput, defaultPayWeek, fixLegacyPayoutWeeks, unpaidWeeks, weekFinished, type CashData } from '../lib/cash';
import { scopeExpenses, type Expense } from '../lib/expenses';
import { noteLatePayments, weekLockOf, weekLockedMsg, weekLockRecord, type Sale } from '../lib/sales';
import { SUPERADMIN_ROLE } from '../lib/permissions';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Card, Notice, Select, Sheet, TextInput, download, toast, useAction } from '../ui/kit';
import { PeriodPicker, usePeriod } from '../ui/period';
import { PrintDialog } from '../ui/print';
import { MoneyField } from './Menus';
import { SendReportSheet, WeekReportSheet } from './DayReport';
import { buildReport } from '../lib/reports';
import { CashDetailSheet } from './CashDetail';
import { replaceRoute, useRoute } from '../ui/nav';

function useData() {
  const sales = useTable<Sale>('sales');
  const expenses = useTable<Expense>('expenses');
  const payouts = useTable<Payout>('payouts');
  const closings = useTable<Closing>('closings');
  const contributions = useTable<Contribution>('contributions');
  return { sales, expenses, payouts, closings, contributions };
}
const nowTime = () => new Date().toTimeString().slice(0, 5);
const signed = (n: number, cur: string) => (n > 0 ? '+' : '') + money(n, cur);

export function DayCashPage() {
  const c = useCompany();
  const can = useCan();
  const d = useData();
  // Jour de caisse choisi (lien « traiter dans le bon jour » : #/caisse-du-jour?jour=2026-12-11)
  const [date, setDate] = useState(() => { const j = new URLSearchParams(location.hash.split('?')[1] ?? '').get('jour'); return j && /^\d{4}-\d{2}-\d{2}$/.test(j) ? j : ymd(); });
  const today = ymd();
  const route = useRoute();
  useEffect(() => { const j = new URLSearchParams(route.split('?')[1] ?? '').get('jour'); if (j && /^\d{4}-\d{2}-\d{2}$/.test(j)) setDate(j); }, [route]);
  useEffect(() => { noteLatePayments().catch(() => {}); }, [d.sales.length]);
  useEffect(() => { noteOpeningReset().catch(() => {}); fixCarriedOpenings().then((n) => { if (n) toast(n > 1 ? `${n} clôtures corrigées : fonds de caisse de la veille retiré` : 'Clôture corrigée : fonds de caisse de la veille retiré'); }).catch(() => {}); }, [d.closings.length]);
  const s = useMemo(() => daySummary(date, d), [date, d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  const cl = d.closings.find((x) => x.date === date);
  const op = openingOf(date, d.closings);
  const [counted, setCounted] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [reopen, setReopen] = useState(false);
  const [editOpening, setEditOpening] = useState(false);
  const [print, setPrint] = useState(false);
  const open = s.status === 'open';
  // 1.8.6 : comptage à l'aveugle. Sans le droit « voir le solde attendu » (Gérante…), ni solde attendu ni écart tant que la caisse est ouverte.
  const seeExpected = can('cash.expected');
  const blind = open && !seeExpected;
  const gap = counted != null && !blind ? counted - s.theoretical : null;
  const logins = useTable<LoginLog>('logins');
  const users = useTable<User>('users');
  const devices = useTable<{ id: string; code?: string; createdAt: string; updatedAt: string }>('devices');
  const hours = useMemo(() => (seeExpected ? hoursLines(dayHours(date, { ...d, logins, users, devices }), date) : []), [seeExpected, date, d.sales, d.expenses, d.payouts, d.closings, d.contributions, logins, users, devices]);
  const cur = c.currency;
  const [detail, setDetail] = useState<CashDetailKind | null>(null);
  const view = cashViewOf(can, useCurrentUser());
  const [contributing, setContributing] = useState(false);
  const [sendFor, setSendFor] = useState<{ date: string; just: boolean } | null>(null);
  // Charges de la semaine / du mois payées ce jour : l'argent sort en entier aujourd'hui, la charge est répartie dans les résultats.
  const spreadKinds = new Set(scopeExpenses(d.expenses, view).filter((e) => e.flow === 'expense' && e.paidBy === 'cash' && e.date === date && e.imputation !== 'day').map((e) => e.imputation));
  const spread = spreadKinds.size ? `Sorti en entier aujourd’hui · charge répartie sur ${[spreadKinds.has('week') ? 'la semaine' : '', spreadKinds.has('month') ? 'le mois' : ''].filter(Boolean).join(' et ')} dans les résultats` : '';
  const lines = cashLines(date, d, view, s);
  const rows: [string, number][] = lines.map((l) => [l.label, l.value]);
  // Bénéfice du jour (provisoire), pour les rôles qui ont le droit de le voir (Administrateur, Gérante).
  const profit = useMemo(() => (can('finance.dayProfit') ? buildReport({ from: date, to: date }, d).result : null), [date, d.sales, d.expenses, d.payouts, d.closings, d.contributions, can('finance.dayProfit')]);
  const doc = () => summaryDoc(c, 'CAISSE DU JOUR', frDate(date + 'T12:00:00') + (open ? ' (non clôturée)' : ' - CLÔTURÉE'), [
    { title: 'Mouvements', rows: [...rows.map(([l, v]) => [l, signed(v, cur)] as [string, string]), ...(blind ? [] : [['SOLDE THÉORIQUE', money(s.theoretical, cur)] as [string, string]])] },
    ...(s.counted != null ? [{ title: 'Clôture', rows: [['Argent compté', money(s.counted, cur)], ['Écart', signed(s.gap ?? 0, cur)], ...(cl?.note ? [['Remarque', cl.note]] : []), ['Clôturée par', cl?.closedByName ?? '']] as [string, string][] }] : []),
  ]);

  return (
    <div className="page">
      <header className="page-head"><h1>Caisse du jour</h1><p className="muted">Argent qui doit se trouver dans la caisse, comptage et clôture.</p></header>
      {weekLockOf(date) && <Notice kind="ok"><span data-testid="day-week-locked">{weekLockedMsg(date, 'modification')}</span></Notice>}
      <div className="period-nav">
        <button type="button" className="icon-btn" aria-label="Jour précédent" onClick={() => setDate(addDays(date, -1))}>‹</button>
        <input className="input" type="date" aria-label="Jour" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <button type="button" className="icon-btn" aria-label="Jour suivant" onClick={() => setDate(addDays(date, 1))}>›</button>
        {open ? <Badge kind="ok">Caisse ouverte</Badge> : <Badge kind="err">Caisse clôturée</Badge>}
      </div>
      <h2 className="cash-day" data-testid="cash-date">Caisse du {frDate(date + 'T12:00:00')}{date === today ? ' (aujourd’hui)' : ''}</h2>
      {date !== today && <Notice kind="info"><span data-testid="cash-other-day">Vous êtes sur la caisse du <strong>{frDate(date + 'T12:00:00')}</strong> : les ventes, encaissements et la clôture faits ici comptent pour le {frDate(date + 'T12:00:00')}, pas pour aujourd’hui.</span></Notice>}
      {s.paidLater.length > 0 && <Notice kind="info"><span data-testid="cash-paid-later">Dont {s.paidLater.length} vente{s.paidLater.length > 1 ? 's' : ''} commandée{s.paidLater.length > 1 ? 's' : ''} ce jour et encaissée{s.paidLater.length > 1 ? 's' : ''} plus tard ({money(s.paidLater.reduce((a, x) => a + x.total, 0), cur)}) : {s.paidLater.map((x) => `${x.number} payé le ${frDate(x.paidDate + 'T12:00:00')} à ${hm(x.paidAt!)}${x.paidByName ? ' par ' + x.paidByName : ''}`).join(' ; ')}. Comptée{s.paidLater.length > 1 ? 's' : ''} ici, au jour de la commande.</span>{' '}<button type="button" className="link inline" data-testid="ct-paidLater" onClick={() => setDetail('paidLater')}>Voir le détail</button></Notice>}
      {s.paidForOtherDays.length > 0 && <Notice kind="warn"><span data-testid="cash-other-days">Reçu ce jour pour des commandes d’autres jours : {money(s.paidForOtherDays.reduce((a, x) => a + x.total, 0), cur)} ({s.paidForOtherDays.map((x) => `${x.number} du ${frDate(x.date + 'T12:00:00')}`).join(', ')}). Cet argent est compté dans la caisse du jour de la commande, pas ici : mettez-le de côté pour cette caisse-là.</span>{' '}<button type="button" className="link inline" data-testid="ct-otherDays" onClick={() => setDetail('otherDays')}>Voir le détail</button></Notice>}
      {open && !op.prevClosed && date === today && <Notice kind="warn">La caisse de la veille ({frDate(op.prevDate + 'T12:00:00')}) n’a pas été clôturée : pensez à la clôturer.</Notice>}
      {s.unpaid.length > 0 && <UnpaidNotice date={date} s={s} onDetail={() => setDetail('unpaid')} />}
      <div className="grid2">
        <Card title="Mouvements de la journée" icon="cash">
          <div className="cash-table" data-testid="cash-table">
            {lines.map(({ kind, label: l, value: v }, i) => (
              <div key={kind} className="ct-line">
                {kind === 'adminIn' || kind === 'adminOut'
                  ? <div className="ct-row ct-static" data-testid={`ct-${kind}`} title="Montant total seulement : le détail est réservé à l’administration."><span>{l}<span className="ct-lock">· total seulement</span></span><strong className={`num ${v < 0 ? 'neg' : ''}`}>{signed(v, cur)}</strong></div>
                  : <button type="button" className="ct-row ct-click" data-testid={`ct-${kind}`} onClick={() => setDetail(kind as CashDetailKind)} aria-label={`${l} : voir le détail`}>
                  <span>{l}</span>
                  <strong className={`num ${v < 0 ? 'neg' : ''}`}>{kind === 'opening' ? money(v, cur) : signed(v, cur)}<span className="ct-go" aria-hidden="true">›</span></strong>
                </button>}
                {kind === 'charges' && spread && <div className="small muted ct-note" data-testid="ct-spread">{spread}</div>}
                {kind === 'opening' && open && can(perm('cash', 'add')) && <button type="button" className="link inline small ct-edit" data-testid="opening-edit" onClick={() => setEditOpening(true)}>Modifier la monnaie laissée</button>}
              </div>
            ))}
            {s.opening === 0 && open && can(perm('cash', 'add')) && <button type="button" className="link inline small ct-edit" data-testid="opening-change" onClick={() => setEditOpening(true)}>+ Monnaie laissée en caisse ce matin (facultatif)</button>}
            {blind ? <div className="ct-row ct-total ct-static" data-testid="ct-expected-hidden" title="Comptez d’abord l’argent : le solde attendu et l’écart s’affichent après la clôture."><span>Solde attendu en caisse</span><strong className="small muted">affiché après la clôture</strong></div>
            : <button type="button" className="ct-row ct-total ct-click" data-testid="ct-theoretical" onClick={() => setDetail('theoretical')} aria-label="Solde théorique : voir le calcul"><span>Solde théorique</span><strong className="num"><span data-testid="theoretical">{money(s.theoretical, cur)}</span><span className="ct-go" aria-hidden="true">›</span></strong></button>}
            {profit != null && !blind && <div className="ct-row ct-profit" data-testid="ct-day-profit" title="Ventes encaissées et recettes, moins les charges du jour et la part des charges de la semaine et du mois : provisoire jusqu’à la fin de la période."><span>Bénéfice du jour (provisoire)<span className="small muted"> · hors caisse, pour information</span></span><strong className={`num ${profit < 0 ? 'neg' : ''}`}>{money(profit, cur)}</strong></div>}
            {s.counted != null && <>
              <div className="ct-row"><span>Argent compté</span><strong className="num">{money(s.counted, cur)}</strong></div>
              <div className={`ct-row ${s.gap ? 'ct-bad' : 'ct-ok'}`}><span>Écart</span><strong className="num" data-testid="gap">{signed(s.gap ?? 0, cur)}</strong></div>
            </>}
          </div>
          {!open && cl && <p className="small muted">Clôturée par {cl.closedByName} le {frDateTime(cl.closedAt!)}{cl.note ? ` · remarque : ${cl.note}` : ''}</p>}
          <div className="row-end">
            {open && can('cash.contribution') && <button className="btn btn-ghost" data-testid="add-contribution" onClick={() => setContributing(true)}><Icon name="wallet" /> Apport du propriétaire</button>}
            {can(perm('cash', 'print')) && <button className="btn btn-ghost" onClick={() => setPrint(true)}><Icon name="printer" /> Imprimer</button>}
            {!open && <button className="btn btn-ghost btn-wa-ghost" data-testid="wa-resend" onClick={() => setSendFor({ date, just: false })}><Icon name="send" /> Renvoyer sur WhatsApp</button>}
            {!open && can('cash.reopen') && <button className="btn btn-ghost" onClick={() => setReopen(true)}>Rouvrir la caisse</button>}
          </div>
        </Card>
        {open && can(perm('cash', 'validate')) && (
          <Card title="Compter et clôturer" icon="check">
            {blind && <Notice kind="info"><span data-testid="blind-help"><strong>Comptez l’argent sans regarder le logiciel.</strong> Saisissez ce que vous avez compté, puis confirmez : le solde attendu et l’écart s’affichent juste après la clôture.</span></Notice>}
            <p className="small muted">En fin de journée, comptez les billets et pièces de la caisse et saisissez le total. <strong>Après la clôture, tout l’argent compté est remis à l’Administrateur</strong> (il le retrouve dans Versements) : la caisse repart de 0 Ar le lendemain. Après la clôture, plus aucune vente, dépense ou versement ne peut être ajouté à ce jour sans réouverture.</p>
            <MoneyField label="Argent compté dans la caisse (Ar)" value={counted} onChange={setCounted} placeholder="Ex. : 125 000" />
            {gap != null && <div className={`cart-change ${gap ? 'is-bad' : ''}`}><span>{gap === 0 ? 'Aucun écart' : gap > 0 ? 'Excédent' : 'Manque'}</span><strong>{signed(gap, cur)}</strong></div>}
            {!blind && <TextInput label={gap ? 'Remarque (obligatoire en cas d’écart)' : 'Remarque (facultatif)'} value={note} onChange={(e) => setNote(e.target.value)} />}
            <div className="row-end"><button className="btn btn-primary" data-testid="close-start" disabled={counted == null} onClick={() => setConfirm(true)}>{blind ? 'Valider le comptage' : `Clôturer la caisse du ${frDate(date + 'T12:00:00')}`}</button></div>
          </Card>
        )}
      </div>
      {seeExpected && (
        <Card title="Horaires" icon="clock">
          <dl className="dl" data-testid="cash-hours">{hours.map((h) => <div key={h.key} data-testid={`hours-${h.key}`}><dt>{h.label}</dt><dd>{h.value}</dd></div>)}</dl>
          <p className="small muted">Ouverture : première connexion sur un appareil du restaurant ou première opération de caisse du jour (la plus tôt). Ventes : heure de la commande.</p>
        </Card>
      )}
      {cl?.history?.length ? (
        <Card title="Historique de cette caisse">
          <div className="list">{cl.history.slice().reverse().map((h, i) => <div key={i} className="list-item static"><div className="li-main"><div className="li-title">{{ close: 'Clôture', reopen: 'Réouverture', opening: 'Monnaie laissée en caisse', fix: 'Correction automatique', recount: 'Recomptage' }[h.action]}</div><div className="li-sub">{frDateTime(h.at)} · {h.byName} · {blind && (h.action === 'close' || h.action === 'fix') ? blindDetail(h.detail) : h.detail}</div></div>{h.action === 'close' && !open && i === cl.history!.length - 1 - cl.history!.map((x) => x.action).lastIndexOf('close') && <button type="button" className="btn btn-ghost btn-sm" data-testid="wa-resend-history" onClick={() => setSendFor({ date, just: false })}><Icon name="send" /> Renvoyer sur WhatsApp</button>}</div>)}</div>
        </Card>
      ) : null}
      {contributing && <ContributionForm date={date} names={[...new Set((d.contributions ?? []).map((x) => x.givenBy))]} onClose={() => setContributing(false)} />}
      {detail && <CashDetailSheet detail={cashDetail(detail, date, d, s, view)} date={date} sales={d.sales} onClose={() => setDetail(null)} />}
      {confirm && <CloseSheet date={date} counted={counted!} note={note} s={s} blind={blind} onClose={() => setConfirm(false)} onDone={() => { setConfirm(false); setCounted(null); setNote(''); setSendFor({ date, just: true }); }} />}
      {sendFor && <SendReportSheet date={sendFor.date} data={d} justClosed={sendFor.just} onClose={() => setSendFor(null)} />}
      {reopen && <ReopenSheet date={date} onClose={() => setReopen(false)} />}
      {editOpening && <OpeningSheet date={date} current={s.opening} onClose={() => setEditOpening(false)} />}
      {print && <PrintDialog title="Imprimer la caisse du jour" docs={[{ key: 'z', label: 'Caisse du jour', build: doc }]} onClose={() => setPrint(false)} />}
    </div>
  );
}

function CloseSheet({ date, counted, note: note0, s, blind, onClose, onDone }: { date: string; counted: number; note: string; s: ReturnType<typeof daySummary>; blind?: boolean; onClose: () => void; onDone: () => void }) {
  const c = useCompany();
  const a = useAction();
  const gap = counted - s.theoretical;
  const [ack, setAck] = useState(false);
  const [note, setNote] = useState(note0);
  const n = s.unpaid.length;
  // Comptage à l'aveugle (1.8.6) : on dit seulement s'il y a un écart (jamais son montant ni le solde attendu) et on demande la remarque.
  // Revenir en arrière pour recompter après l'annonce d'un écart est noté (historique de la caisse, journal, rapport du jour).
  const back = () => { if (blind && gap !== 0) noteRecount(date, counted).catch(() => {}); onClose(); };
  const needNote = gap !== 0 && note.trim().length < 3;
  return (
    <Sheet title={`Clôturer la caisse du ${frDate(date + 'T12:00:00')}`} onClose={back}>
      <div className="close-day" data-testid="close-date"><span className="small muted">Jour de caisse clôturé (date des mouvements)</span><strong>{frDate(date + 'T12:00:00')}</strong>
        {date !== ymd() && <span className="small">Clôture faite aujourd’hui ({frDate(ymd() + 'T12:00:00')}) pour les mouvements du {frDate(date + 'T12:00:00')} : elle alimente le compte du {frDate(date + 'T12:00:00')}.</span>}</div>
      {n > 0 && (
        <div className="stack-s" data-testid="close-unpaid">
          <Notice kind="error"><strong>Attention : {n} vente{n > 1 ? 's' : ''} non payée{n > 1 ? 's' : ''}</strong> ({money(s.unpaidTotal, c.currency)}). {n > 1 ? 'Ces clients ne sont peut-être pas passés à la caisse. Ces ventes ne sont pas comptées' : 'Ce client n’est peut-être pas passé à la caisse. Cette vente n’est pas comptée'} dans la caisse.</Notice>
          <UnpaidList list={s.unpaid} />
          <label className="check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> J’ai vérifié : clôturer quand même ({n > 1 ? 'ces ventes resteront « Non payées » et pourront être encaissées' : 'cette vente restera « Non payée » et pourra être encaissée'} plus tard)</label>
        </div>
      )}
      <dl className="dl">
        <div><dt>Jour</dt><dd>{frDate(date + 'T12:00:00')}</dd></div>
        {!blind && <div><dt>Solde théorique</dt><dd>{money(s.theoretical, c.currency)}</dd></div>}
        <div><dt>Argent compté</dt><dd data-testid="close-counted">{money(counted, c.currency)}</dd></div>
        {!blind && <div><dt>Écart</dt><dd>{signed(gap, c.currency)}</dd></div>}
      </dl>
      {blind && (gap !== 0
        ? <div className="stack-s" data-testid="blind-gap"><Notice kind="warn"><span><strong>L’argent compté ne correspond pas au solde attendu.</strong> Expliquez l’écart dans la remarque (obligatoire) avant de valider. Le montant de l’écart s’affiche après la clôture. Si vous revenez en arrière pour recompter, ce premier comptage reste noté.</span></Notice>
            <TextInput label="Remarque (obligatoire en cas d’écart)" value={note} onChange={(e) => setNote(e.target.value)} autoFocus placeholder="Ex. : erreur de monnaie, billet manquant" data-testid="blind-note" /></div>
        : <div className="stack-s"><p className="small muted" data-testid="blind-nogap">Vérifiez l’argent compté, puis confirmez la clôture.</p><TextInput label="Remarque (facultatif)" value={note} onChange={(e) => setNote(e.target.value)} /></div>)}
      {a.error && <div className="field-error" role="alert">{a.error}</div>}
      <div className="row-end">
        <button className="btn btn-ghost" onClick={back}>{blind && gap !== 0 ? 'Recompter' : 'Retour'}</button>
        {n > 0 && <a className="btn btn-ghost" href={`#/ventes?statut=non-payees&jour=${date}`}>Voir les ventes non payées</a>}
        <button className="btn btn-primary" data-testid="close-confirm" disabled={a.busy || (n > 0 && !ack) || (!!blind && needNote)} onClick={() => a.run(async () => { await closeDay(date, counted, note, s, ack); toast('Caisse clôturée'); onDone(); })}>Confirmer la clôture</button>
      </div>
    </Sheet>
  );
}
const hm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
function UnpaidList({ list }: { list: Sale[] }) {
  const c = useCompany();
  return (
    <div className="list" data-testid="unpaid-list">
      {list.map((x) => (
        <a key={x.id} className="list-item" href={`#/ventes?statut=non-payees&jour=${x.date}&ticket=${encodeURIComponent(x.number)}`}>
          <div className="li-main"><div className="li-title">{x.number} · commande {hm(x.at)} <Badge kind="warn">Non payée</Badge></div>
            <div className="li-sub">{x.sellerName ?? '—'} · {x.lines.map((l) => `${l.qty} × ${l.name}`).join(', ')}</div></div>
          <strong className="num">{money(x.total, c.currency)}</strong>
        </a>
      ))}
    </div>
  );
}
function UnpaidNotice({ date, s, onDetail }: { date: string; s: ReturnType<typeof daySummary>; onDetail: () => void }) {
  const c = useCompany();
  const [show, setShow] = useState(false);
  const n = s.unpaid.length;
  return (
    <div className="stack-s" data-testid="cash-unpaid">
      <Notice kind="warn"><strong>{n} vente{n > 1 ? 's' : ''} non payée{n > 1 ? 's' : ''}</strong> : {money(s.unpaidTotal, c.currency)} reste{n > 1 ? 'nt' : ''} à encaisser. Elle{n > 1 ? 's ne sont' : ' n’est'} pas comptée{n > 1 ? 's' : ''} dans la caisse.{' '}
        <button type="button" className="link inline" data-testid="ct-unpaid" onClick={onDetail}>Voir le détail</button>{' · '}
        <button type="button" className="link inline" onClick={() => setShow(!show)}>{show ? 'Masquer la liste' : 'Voir la liste'}</button>{' · '}
        <a className="link inline" href={`#/ventes?statut=non-payees&jour=${date}`}>Encaisser</a></Notice>
      {show && <UnpaidList list={s.unpaid} />}
    </div>
  );
}
export function ReopenSheet({ date, onClose, onDone }: { date: string; onClose: () => void; onDone?: () => void }) {
  const [reason, setReason] = useState('');
  const a = useAction();
  return (
    <Sheet title={`Rouvrir la caisse du ${frDate(date + 'T12:00:00')}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await reopenDay(date, reason); toast(`Caisse rouverte : ${frDate(date + 'T12:00:00')}`); (onDone ?? onClose)(); }); }}>
        <Notice kind="warn">La réouverture est enregistrée dans le journal avec votre nom et le motif. Pensez à clôturer de nouveau après la correction.</Notice>
        <TextInput label="Motif de la réouverture" value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus placeholder="Ex. : vente oubliée, erreur de comptage" />
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Retour</button><button className="btn btn-primary" disabled={a.busy}>Rouvrir</button></div>
      </form>
    </Sheet>
  );
}
function OpeningSheet({ date, current, onClose }: { date: string; current: number; onClose: () => void }) {
  const [v, setV] = useState<number | null>(current);
  const a = useAction();
  return (
    <Sheet title="Monnaie laissée en caisse ce matin" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await setOpening(date, v ?? 0); toast('Monnaie laissée en caisse enregistrée'); onClose(); }); }}>
        <p className="small muted">Facultatif. Par défaut la caisse repart de 0 Ar : chaque soir, tout l’argent compté est remis à l’Administrateur. Saisissez ici seulement la monnaie laissée exprès dans la caisse ce matin (notée au journal).</p>
        <MoneyField label="Monnaie laissée en caisse ce matin (Ar)" value={v} onChange={setV} autoFocus />
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" disabled={a.busy}>Enregistrer</button></div>
      </form>
    </Sheet>
  );
}

/** Document imprimable d'une semaine de versement (page et historique). */
function weekDoc(c: ReturnType<typeof useCompany>, monday: string, d: ReturnType<typeof useData>) {
  const cur = c.currency;
  const w = weekSummary(monday, d), days = weekDays(monday, d, ymd()), reco = weekReconcile(monday, d, w);
  const cancelled = new Set(d.payouts.filter((x) => x.cancelOf).map((x) => x.cancelOf));
  const cancelledC = new Set((d.contributions ?? []).filter((x) => x.cancelOf).map((x) => x.cancelOf));
  const alertDay = (x: WeekDay) => !x.future && x.status !== 'closed' && (x.activity || x.status === 'open');
  const lock = weekLockRecord(monday);
  return summaryDoc(c, 'VERSEMENTS DE LA SEMAINE', `du ${frDate(w.range.from + 'T12:00:00')} au ${frDate(w.range.to + 'T12:00:00')}${lock?.status === 'locked' ? ' - VERSÉE ET VERROUILLÉE' : ''}`, [
    { title: 'Les 7 jours (clôtures de caisse)', rows: days.map((x, i) => [`${DAYS[i].slice(0, 3)} ${x.date.slice(8)}/${x.date.slice(5, 7)} ${x.status === 'closed' ? 'clôturé' : alertDay(x) ? 'NON CLÔTURÉ' : x.future ? 'à venir' : '—'}${x.gap ? ' · écart ' + signed(x.gap, cur) : ''}`, money(x.sales, cur)] as [string, string]) },
    { title: 'Versement au grand patron', rows: [['Argent remis par la Gérante', money(w.handed, cur)], ...(w.handedAdjust ? [['Monnaie du matin, apports, versements pris en caisse', signed(-w.handedAdjust, cur)] as [string, string]] : []), ...(w.pending ? [['Jours pas encore clôturés', signed(w.pending, cur)] as [string, string]] : []), ['Dépenses payées par l’Administrateur', signed(-w.adminExpenses, cur)], ...w.adminList.map((e) => [`  ${e.date.slice(8)}/${e.date.slice(5, 7)} ${e.categoryName}${e.description ? ' · ' + e.description : ''}`, money(e.total, cur)] as [string, string]), ['À VERSER AU GRAND PATRON', money(w.due, cur)], ['Déjà versé', money(w.paid, cur)], ...(w.contributed ? [['Apports du propriétaire', money(w.contributed, cur)] as [string, string]] : []), [w.remaining >= 0 ? 'RESTE À VERSER' : 'TROP VERSÉ', money(Math.abs(w.remaining), cur)]] },
    { title: 'Versements', rows: w.payouts.filter((x) => !x.cancelOf && !cancelled.has(x.id)).map((x) => [`${x.date.slice(8)}/${x.date.slice(5, 7)} ${x.time} versé au grand patron`, money(x.amount, cur)]) },
    { title: 'Apports du propriétaire', rows: w.contributions.filter((x) => !cancelledC.has(x.id)).map((x) => [`${x.date.slice(8)}/${x.date.slice(5, 7)} ${x.time} ${x.givenBy}`, money(x.amount, cur)]) },
    { title: 'Bénéfice de la semaine', rows: [['Ventes + recettes', money(w.sales + w.income, cur)], ['Charges imputées', money(-w.chargesImputed, cur)], [w.result >= 0 ? 'BÉNÉFICE (EXCÉDENT)' : 'DÉFICIT', money(w.result, cur)]] },
    { title: reco.lines.length ? 'Rapprochement : différence expliquée' : 'Rapprochement : À verser = Bénéfice', rows: [['À verser', money(reco.due, cur)], ...reco.lines.map((l) => [l.label, signed(l.amount, cur)] as [string, string]), ['= BÉNÉFICE DE LA SEMAINE', money(reco.total, cur)]] },
  ]);
}

// ---------- Versements hebdomadaires (1.7.4 : les 7 clôtures, versement au grand patron, résultat, rapprochement) ----------
const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
export function PayoutsPage() {
  const c = useCompany();
  const can = useCan();
  const d = useData();
  // Semaine choisie dans l'adresse (#/versements?semaine=2026-12-07) : « Retour » depuis la Caisse du jour y revient.
  // Comme TSENA-1 : le versement de la semaine paie toujours la semaine PASSÉE → on ouvre la dernière semaine terminée non versée.
  const [prevShown] = useState(() => { const m = defaultPayWeek(d); return m !== mondayOf(ymd()) ? m : undefined; });
  const p = usePeriod('week', (() => { const j = new URLSearchParams(location.hash.split('?')[1] ?? '').get('semaine'); return j && /^\d{4}-\d{2}-\d{2}$/.test(j) ? j : prevShown; })());
  // Lien vers une autre semaine alors que la page est déjà ouverte (#/versements?semaine=…) : on suit l'adresse.
  const route = useRoute();
  useEffect(() => { const j = new URLSearchParams(route.split('?')[1] ?? '').get('semaine'); if (j && /^\d{4}-\d{2}-\d{2}$/.test(j) && mondayOf(j) !== mondayOf(p.date)) p.setDate(j); }, [route]);
  const w = useMemo(() => weekSummary(p.date, d), [p.date, d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  const days = useMemo(() => weekDays(p.date, d, ymd()), [p.date, d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  const reco = useMemo(() => weekReconcile(p.date, d, w), [w, d.expenses, d.sales]);
  const [adding, setAdding] = useState(false);
  const [contributing, setContributing] = useState(false);
  const [cancelC, setCancelC] = useState<Contribution | null>(null);
  const cancelledC = new Set((d.contributions ?? []).filter((x) => x.cancelOf).map((x) => x.cancelOf));
  const [receipt, setReceipt] = useState<Payout | null>(null);
  const [cancelling, setCancelling] = useState<Payout | null>(null);
  const [print, setPrint] = useState(false);
  const [report, setReport] = useState<{ just: boolean; monday?: string } | null>(null);
  const [moving, setMoving] = useState<Payout | null>(null);
  const [reopening, setReopening] = useState(false);
  const [detailWeek, setDetailWeek] = useState<string | null>(null);
  const me = useCurrentUser();
  useTable('settings'); // verrou de semaine : se met à jour dès qu'il change (ici ou sur un autre appareil)
  const lock = weekLockRecord(w.range.from);
  const locked = lock?.status === 'locked';
  const state = weekPayState(w);
  const blocker = lockBlocker(w, ymd());
  const a = useAction();
  const cur = c.currency;
  const cancelled = new Set(d.payouts.filter((x) => x.cancelOf).map((x) => x.cancelOf));
  // Circuit réel : argent remis par la Gérante à chaque clôture → l'Administrateur paie les grosses dépenses → le reste au grand patron.
  const flow: [string, number, string][] = [[`Argent remis par la Gérante (${w.closedDays} clôture${w.closedDays > 1 ? 's' : ''} de la semaine)`, w.handed, 'pb-handed'],
    ...(w.handedAdjust ? [['Dont monnaie du matin, apports et versements déjà passés par la caisse (pas gagnés cette semaine)', -w.handedAdjust, 'pb-adjust'] as [string, number, string]] : []),
    ...(w.pending !== 0 || w.unclosed.length ? [['Jours pas encore clôturés (argent encore dans la caisse, provisoire)', w.pending, 'pb-pending'] as [string, number, string]] : []),
    ['Dépenses payées par l’Administrateur', -w.adminExpenses, 'pb-admin'], ...(w.adminIncome ? [['Recettes reçues par l’Administrateur', w.adminIncome, 'pb-admin-income'] as [string, number, string]] : [])];
  const alertDay = (x: WeekDay) => !x.future && x.status !== 'closed' && (x.activity || x.status === 'open');
  const unclosed = days.filter(alertDay);
  const tot = days.reduce((t, x) => ({ sales: t.sales + x.sales, exp: t.exp + x.cashExpenses, inc: t.inc + x.incomeCash, con: t.con + x.contributions, pay: t.pay + x.payouts, gap: t.gap + (x.gap ?? 0) }), { sales: 0, exp: 0, inc: 0, con: 0, pay: 0, gap: 0 });
  const withIncome = tot.inc !== 0;
  const open = (date: string) => { replaceRoute(`/versements?semaine=${w.range.from}`); location.hash = `/caisse-du-jour?jour=${date}`; };
  const doc = () => weekDoc(c, p.date, d);
  const exportCsv = () => download(toCsv([['Type', 'Date', 'Heure', 'Montant', 'Reçu par / apporté par', 'Remis par', 'Remarque', 'Saisi par', 'Statut'],
    ...d.payouts.filter((x) => !x.cancelOf && payWeek(x) === w.range.from).map((x) => ['Versement au propriétaire', x.date, x.time, x.amount, x.receivedBy, x.handedBy ?? x.byName ?? '', x.note, x.byName ?? '', cancelled.has(x.id) ? 'Annulé' : 'Valide']),
    ...(d.contributions ?? []).filter((x) => !x.cancelOf && x.date >= w.range.from && x.date <= w.range.to).map((x) => ['Apport du propriétaire', x.date, x.time, x.amount, x.givenBy, '', x.note, x.byName ?? '', cancelledC.has(x.id) ? 'Annulé' : 'Valide'])]), `versements-${w.range.from}.csv`);
  const canAdd = can(perm('payouts', 'add')) && !locked;
  const finished = weekFinished(w.range.from);
  const todo = useMemo(() => unpaidWeeks(d), [d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  // Versements 1.7.4 saisis le lundi (ou après) : rattachés à la semaine passée, une fois, noté au journal.
  useEffect(() => { fixCarriedOpenings().then((n) => { if (n) toast(n > 1 ? `${n} clôtures corrigées : fonds de caisse de la veille retiré` : 'Clôture corrigée : fonds de caisse de la veille retiré'); }).catch(() => {}); }, [d.closings.length]);
  useEffect(() => { if (!can(perm('payouts', 'add'))) return; fixLegacyPayoutWeeks().then((n) => { if (n) toast(n > 1 ? `${n} versements rattachés à la semaine de leurs opérations` : 'Versement rattaché à la semaine de ses opérations (semaine passée)'); }).catch(() => {}); }, [d.payouts.length]);

  return (
    <div className="page">
      <header className="page-head"><h1>Versements</h1><p className="muted">Semaine du lundi au dimanche : les clôtures de caisse des 7 jours, puis le versement au grand patron. Un versement n’est pas une dépense.</p></header>
      <div className="row-between">
        <PeriodPicker p={p} kinds={['week']} />
        <div className="row">
          {can('cash.contribution') && <button className="btn btn-ghost" data-testid="add-contribution" onClick={() => setContributing(true)}><Icon name="wallet" /> Apport du propriétaire</button>}
          <button className="btn btn-wa" data-testid="week-report-open" onClick={() => setReport({ just: false })}><Icon name="send" /> Rapport de la semaine (WhatsApp)</button>
        </div>
      </div>
      <div className="kpis">
        <div className="kpi"><span>À verser pour la semaine</span><strong data-testid="w-due">{money(w.due, cur)}</strong></div>
        <div className="kpi"><span>Déjà versé</span><strong data-testid="w-paid">{money(w.paid, cur)}</strong></div>
        <div className="kpi"><span>Apports du propriétaire</span><strong data-testid="w-contributed">{money(w.contributed, cur)}</strong></div>
        <div className="kpi"><span>Net reçu par le propriétaire</span><strong data-testid="w-net">{money(w.netPaid, cur)}</strong><small className="muted">versements − apports</small></div>
        <div className={`kpi ${w.remaining < 0 ? 'kpi-warn' : ''}`}><span>{w.remaining >= 0 ? 'Reste à verser' : 'Trop versé'}</span><strong data-testid="w-remaining">{money(Math.abs(w.remaining), cur)}</strong></div>
        <div className={`kpi ${w.result >= 0 ? 'kpi-ok' : 'kpi-bad'}`}><span>{w.result >= 0 ? 'Excédent de la semaine' : 'Déficit de la semaine'}</span><strong data-testid="w-result">{money(w.result, cur)}</strong></div>
      </div>
      {prevShown && mondayOf(p.date) === prevShown && !location.hash.includes('semaine=') && <Notice kind="info"><span data-testid="week-prev-shown">La dernière semaine terminée{weekPayState(w) === 'paid' ? '' : ' pas encore entièrement versée'} est affichée : le versement de la semaine paie toujours les opérations de la semaine passée (lundi → dimanche), même s’il est fait le lundi ou plus tard. <button className="link inline" onClick={() => p.setDate(ymd())}>Voir la semaine en cours</button></span></Notice>}
      {locked ? <Notice kind="ok"><span data-testid="week-locked"><strong>Semaine entièrement versée et verrouillée</strong>{lock?.lockedAt ? ` le ${frDateTime(lock.lockedAt)}` : ''}{lock?.lockedByName ? ` (${lock.lockedByName})` : ''}. Plus aucune modification possible sur ses ventes, encaissements, achats et dépenses, clôtures et versements.{' '}
          {me?.roleId === SUPERADMIN_ROLE ? <button className="btn btn-ghost btn-sm" data-testid="week-reopen" onClick={() => setReopening(true)}>Rouvrir la semaine</button> : <span className="muted">Seul le Super Administrateur peut la rouvrir.</span>}</span></Notice>
        : lock?.reopenedAt ? <Notice kind="warn"><span data-testid="week-reopened">Semaine rouverte le {frDateTime(lock.reopenedAt)} par {lock.reopenedByName} · motif : {lock.reopenReason}. {lock.reportSentAt ? 'Rapport renvoyé au patron.' : <strong>Après correction, renvoyez le rapport de la semaine au patron.</strong>}{' '}
          {can(perm('payouts', 'add')) && !blocker && <button className="btn btn-ghost btn-sm" data-testid="week-relock" onClick={() => a.run(async () => { await relockWeek(w.range.from); toast('Semaine verrouillée'); })}>Verrouiller à nouveau</button>}</span></Notice>
        : state !== 'none' && <Notice kind={state === 'paid' ? 'ok' : 'info'}><span data-testid="week-paystate">{state === 'paid' ? 'Semaine entièrement versée' : `Versement partiel : reste ${money(w.remaining, cur)} à verser`}{blocker ? ` · pas encore verrouillée : ${blocker}.` : '.'}</span></Notice>}
      {a.error && <div className="field-error" role="alert">{a.error}</div>}
      {unclosed.length > 0 && <Notice kind="warn"><span data-testid="week-unclosed">{unclosed.length === 1 ? 'Un jour n’est pas clôturé' : `${unclosed.length} jours ne sont pas clôturés`} : {unclosed.map((x) => `${DAYS[days.indexOf(x)].toLowerCase()} ${x.date.slice(8)}/${x.date.slice(5, 7)}`).join(', ')}. Les montants de ces jours peuvent encore changer ; demandez à la Gérante de clôturer la caisse.</span></Notice>}
      <Card title="Les 7 jours de la semaine : clôtures de caisse" icon="cash">
        <p className="small muted">Touchez un jour pour ouvrir sa Caisse du jour en détail. <span data-testid="week-days-sum">Ventes de la semaine ({money(w.sales, cur)}) = somme des ventes encaissées des 7 jours ci-dessous.</span></p>
        <div className="table-wrap"><table className="t week-days" data-testid="week-days">
          <thead><tr><th>Jour</th><th>Clôture</th><th className="r">Ventes encaissées</th><th className="r">Dépenses caisse</th>{withIncome && <th className="r">Recettes caisse</th>}<th className="r">Apports</th><th className="r">Versements</th><th className="r">Solde théorique</th><th className="r">Argent compté</th><th className="r">Écart</th><th className="r">Remis à l’Administrateur</th></tr></thead>
          <tbody>{days.map((x, i) => {
            const alert = alertDay(x);
            return (
              <Fragment key={x.date}>
              <tr data-testid={`wd-${x.date}`} className={`wd-row ${alert ? 'wd-alert' : ''} ${x.future ? 'wd-future' : ''}`} tabIndex={0} role="link" aria-label={`Ouvrir la Caisse du jour du ${DAYS[i].toLowerCase()} ${x.date.slice(8)}/${x.date.slice(5, 7)}`} onClick={() => open(x.date)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(x.date); } }}>
                <td className="wd-day"><strong>{DAYS[i]}</strong> {x.date.slice(8)}/{x.date.slice(5, 7)} <span className="ct-go" aria-hidden>›</span></td>
                <td className="wd-close">{x.status === 'closed' ? <><Badge kind="ok">Clôturé</Badge><div className="small muted">{x.closedBy ?? '—'}{x.closedAt ? ` à ${hm(x.closedAt)}${x.closedAt.slice(0, 10) !== x.date ? ` le ${frDate(x.closedAt)}` : ''}` : ''}</div></>
                  : alert ? <Badge kind="err"><Icon name="alert" /> Non clôturé</Badge> : x.future ? <span className="muted small">à venir</span> : <span className="muted small">pas d’activité</span>}</td>
                <td className="r num" data-label="Ventes encaissées">{money(x.sales, cur)}{x.salesCount > 0 && <div className="small muted">{x.salesCount} vente{x.salesCount > 1 ? 's' : ''}</div>}</td>
                <td className={`r num${x.cashExpenses ? '' : ' wd-nil'}`} data-label="Dépenses caisse">{x.cashExpenses ? signed(-x.cashExpenses, cur) : '—'}</td>
                {withIncome && <td className={`r num${x.incomeCash ? '' : ' wd-nil'}`} data-label="Recettes caisse">{x.incomeCash ? signed(x.incomeCash, cur) : '—'}</td>}
                <td className={`r num${x.contributions ? '' : ' wd-nil'}`} data-label="Apports">{x.contributions ? signed(x.contributions, cur) : '—'}</td>
                <td className={`r num${x.payouts ? '' : ' wd-nil'}`} data-label="Versements">{x.payouts ? signed(-x.payouts, cur) : '—'}</td>
                <td className={`r num${x.future && !x.activity ? ' wd-nil' : ''}`} data-label="Solde théorique">{x.future && !x.activity ? '—' : money(x.theoretical, cur)}</td>
                <td className={`r num${x.counted != null ? '' : ' wd-nil'}`} data-label="Argent compté">{x.counted != null ? money(x.counted, cur) : '—'}</td>
                <td data-label="Écart" className={`r num ${x.gap == null ? 'wd-nil ' : ''}${x.gap ? (x.gap < 0 ? 'neg' : 'pos') : ''}`}>{x.gap != null ? signed(x.gap, cur) : '—'}</td>
                <td className={`r num${x.handed != null || alert ? '' : ' wd-nil'}`} data-label="Remis à l’Administrateur">{x.handed != null ? <strong>{money(x.handed, cur)}</strong> : alert ? <span className="small muted">pas encore</span> : '—'}</td>
              </tr>
              {x.note ? <tr className={`wd-note-row ${alert ? 'wd-alert' : ''}`} data-testid={`wd-note-${x.date}`}><td colSpan={withIncome ? 11 : 10}><span className="wd-note-label">Remarque de la clôture :</span> {x.note}</td></tr> : null}
              </Fragment>
            );
          })}</tbody>
          <tfoot><tr data-testid="wd-total"><td><strong>Total semaine</strong></td><td className="small muted">{w.closedDays}/7 clôturé{w.closedDays > 1 ? 's' : ''}</td>
            <td className="r num" data-label="Ventes encaissées"><strong data-testid="wd-total-sales">{money(tot.sales, cur)}</strong></td><td className="r num" data-label="Dépenses caisse">{signed(-tot.exp, cur)}</td>{withIncome && <td className="r num" data-label="Recettes caisse">{signed(tot.inc, cur)}</td>}
            <td className="r num" data-label="Apports">{signed(tot.con, cur)}</td><td className="r num" data-label="Versements">{signed(-tot.pay, cur)}</td><td className="wd-empty"></td><td className="wd-empty"></td><td className="r num" data-label="Écarts"><strong data-testid="wd-total-gap">{signed(tot.gap, cur)}</strong></td><td className="r num" data-label="Remis à l’Administrateur"><strong data-testid="wd-total-handed">{money(w.handed, cur)}</strong></td></tr></tfoot>
        </table></div>
      </Card>
      <div className="grid2">
        <Card title="Versement au grand patron" icon="wallet">
          <div className="pb-status" data-testid="pb-status">{locked ? <Badge kind="ok">Versée · semaine verrouillée</Badge> : state === 'paid' ? <Badge kind="ok">Versée</Badge> : !finished ? <Badge>Semaine en cours</Badge> : state === 'partial' ? <Badge kind="warn">Partiel</Badge> : <Badge kind="warn">À verser</Badge>}
            <span className="small muted"> Du lundi {frDate(w.range.from + 'T12:00:00')} au dimanche {frDate(w.range.to + 'T12:00:00')}{!finished && !locked && state !== 'paid' ? ' · semaine pas terminée : son versement se fera à partir du dimanche soir (après la clôture) ou du lundi.' : ''}</span></div>
          <div className="cash-table">
            {flow.map(([l, v, id]) => <div key={id} className="ct-row" data-testid={id}><span>{l}</span><strong className={`num ${v < 0 ? 'neg' : ''}`}>{signed(v, cur)}</strong></div>)}
            {w.adminList.length > 0 && <div className="admin-exp" data-testid="admin-expenses">
              {w.adminList.map((e) => <div key={e.id} className="ct-row small"><span>· {e.date.slice(8)}/{e.date.slice(5, 7)} {e.categoryName}{e.description ? ` · ${e.description}` : ''}</span><span className="num">{money(e.total, cur)}</span></div>)}
            </div>}
            <div className="ct-row ct-total"><span>À verser au grand patron</span><strong className="num" data-testid="pb-due">{money(w.due, cur)}</strong></div>
            <div className="ct-row"><span>Déjà versé</span><strong className="num neg">{signed(-w.paid, cur)}</strong></div>
            {w.contributed !== 0 && <div className="ct-row"><span>Apports du propriétaire (remis dans la caisse)</span><strong className="num">{signed(w.contributed, cur)}</strong></div>}
            <div className="ct-row ct-total"><span>{w.remaining >= 0 ? 'Reste à verser' : 'Trop versé'}</span><strong className="num" data-testid="pb-remaining">{money(Math.abs(w.remaining), cur)}</strong></div>
            {w.closedDays > 0 && <div className="ct-row"><span className="small muted">dont écarts de caisse aux clôtures (déjà dans l’argent remis)</span><span className="num small">{signed(w.gaps, cur)}</span></div>}
          </div>
          <h3 className="sub-title">Versements de la semaine</h3>
          <div className="list wrap-list" data-testid="payout-list">
            {w.payouts.length === 0 && <div className="empty">Aucun versement cette semaine.</div>}
            {w.payouts.map((x) => (
              <div key={x.id} className={`list-item static ${cancelled.has(x.id) ? 'off' : ''}`}>
                <div className="li-main"><div className="li-title">{money(x.amount, cur)} · versé au grand patron {cancelled.has(x.id) && <Badge kind="err">Annulé</Badge>}</div>
                  <div className="li-sub">Versé le {frDate(x.date + 'T12:00:00')} {x.time} · saisi par {x.byName}{x.handedBy && x.handedBy !== x.byName ? ` · remis par ${x.handedBy}` : ''}{x.receivedBy && x.receivedBy !== 'Grand patron' ? ` · reçu par ${x.receivedBy}` : ''}{x.note ? ` · ${x.note}` : ''}</div></div>
                {!cancelled.has(x.id) && can(perm('payouts', 'print')) && <button className="btn btn-ghost btn-sm" data-testid="payout-receipt" onClick={() => setReceipt(x)}><Icon name="printer" /> Reçu</button>}
                {!cancelled.has(x.id) && !locked && canAdd && <button className="btn btn-ghost btn-sm" data-testid="payout-move" onClick={() => setMoving(x)}>Changer de semaine</button>}
                {!cancelled.has(x.id) && !locked && can(perm('payouts', 'delete')) && <button className="btn btn-ghost btn-sm" onClick={() => setCancelling(x)}>Annuler</button>}
              </div>
            ))}
          </div>
          <div className="row-wrap pb-actions">
            {canAdd && <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="wallet" /> Nouveau versement</button>}
            {w.payouts.length > 0 && <button className="btn btn-wa" data-testid="week-report-after" onClick={() => setReport({ just: false })}><Icon name="send" /> Envoyer le rapport de la semaine au patron sur WhatsApp</button>}
          </div>
        </Card>
        <Card title="Résultat de la semaine" icon="journal">
          <div className="cash-table">
            <div className="ct-row"><span>Ventes encaissées</span><strong className="num">{money(w.sales, cur)}</strong></div>
            <div className="ct-row"><span>Recettes diverses</span><strong className="num">{signed(w.income, cur)}</strong></div>
            <div className="ct-row"><span>Charges de la semaine (achats du jour, part des achats de la semaine et des charges du mois, quel que soit le payeur)</span><strong className="num neg">{signed(-w.chargesImputed, cur)}</strong></div>
            <div className={`ct-row ct-total ${w.result >= 0 ? 'ct-ok' : 'ct-bad'}`}><span>{w.result >= 0 ? 'Excédent' : 'Déficit'}</span><strong className="num">{money(w.result, cur)}</strong></div>
          </div>
          <p className="small muted">C’est le bénéfice de la semaine. Les apports et les versements n’y entrent pas.</p>
        </Card>
      </div>
      <PayoutHistory d={d} onOpen={setDetailWeek} current={w.range.from} todo={todo} onPick={(m) => { replaceRoute(`/versements?semaine=${m}`); p.setDate(m); window.scrollTo(0, 0); }} />
      <Card title="Rapprochement : « À verser » et « Résultat de la semaine »" icon="list">
        <Notice kind={reco.lines.length ? 'info' : 'ok'}><span data-testid="reco-explain"><strong>À verser ({money(w.due, cur)})</strong> = l’argent remis par la Gérante, moins ce que l’Administrateur a payé avec. <strong>Résultat ({money(w.result, cur)})</strong> = le bénéfice de la semaine. {reco.lines.length
          ? <>Il reste une différence de <strong>{signed(w.result - w.due, cur)}</strong> : elle vient des lignes ci-dessous (dépenses payées par le Propriétaire hors restaurant, part des charges du mois, achat payé une autre semaine, écarts de caisse…).</>
          : <>Ils tombent juste : tout l’argent de la semaine est passé par la caisse ou par l’Administrateur.</>}</span></Notice>
        <div className="cash-table reco" data-testid="week-reco">
          <div className="ct-row ct-total"><span>À verser au grand patron</span><strong className="num">{money(reco.due, cur)}</strong></div>
          {reco.lines.map((l) => (
            <div key={l.key} className="ct-row" data-testid={`reco-${l.key}`}><span>{l.label}{l.hint && <div className="small muted">{l.hint}</div>}</span><strong className={`num ${l.amount < 0 ? 'neg' : ''}`} data-testid={`reco-${l.key}-amt`}>{signed(l.amount, cur)}</strong></div>
          ))}
          {reco.lines.length === 0 && <div className="ct-row"><span className="muted">Aucune différence</span><strong className="num">0 Ar</strong></div>}
          <div className={`ct-row ct-total ${reco.total >= 0 ? 'ct-ok' : 'ct-bad'}`}><span>= Résultat de la semaine {reco.ok ? <Badge kind="ok">vérifié</Badge> : <Badge kind="err">à vérifier</Badge>}</span><strong className="num" data-testid="reco-total">{money(reco.total, cur)}</strong></div>
        </div>
        {reco.unpaidCount > 0 && <p className="small muted" data-testid="reco-unpaid">À noter : {reco.unpaidCount} commande{reco.unpaidCount > 1 ? 's' : ''} de la semaine pas encore payée{reco.unpaidCount > 1 ? 's' : ''} ({money(reco.unpaidTotal, cur)}). Elles ne comptent ni dans l’argent à verser ni dans le résultat tant qu’elles ne sont pas encaissées.</p>}
      </Card>
      <Card title="Apports du propriétaire de la semaine" icon="wallet">
        <p className="small muted">Argent mis dans la caisse par le propriétaire pour aider au fonctionnement. Ce n’est ni une recette ni une charge : le résultat de la semaine ne change pas.</p>
        <div className="list" data-testid="contribution-list">
          {w.contributions.length === 0 && <div className="empty">Aucun apport cette semaine.</div>}
          {w.contributions.map((x) => (
            <div key={x.id} className={`list-item static ${cancelledC.has(x.id) ? 'off' : ''}`}>
              <div className="li-main"><div className="li-title">{money(x.amount, cur)} · apporté par {x.givenBy} {cancelledC.has(x.id) && <Badge kind="err">Annulé</Badge>}</div>
                <div className="li-sub">Caisse du {frDate(x.date + 'T12:00:00')} {x.time} · saisi par {x.byName}{x.note ? ` · ${x.note}` : ''}</div></div>
              {!cancelledC.has(x.id) && can('cash.contribution') && <button className="btn btn-ghost btn-sm" onClick={() => setCancelC(x)}>Annuler</button>}
            </div>
          ))}
        </div>
      </Card>
      <div className="row-end">
        {can(perm('payouts', 'print')) && <button className="btn btn-ghost" onClick={() => setPrint(true)}><Icon name="printer" /> Imprimer</button>}
        {can(perm('payouts', 'export')) && <button className="btn btn-ghost" onClick={exportCsv}><Icon name="download" /> Exporter (CSV)</button>}
      </div>
      {adding && <PayoutForm shown={w.range.from} d={d} names={[...new Set(d.payouts.map((x) => x.receivedBy))]} onClose={() => setAdding(false)} onSaved={(wk) => { if (wk !== w.range.from) { replaceRoute(`/versements?semaine=${wk}`); p.setDate(wk); } setReport({ just: true, monday: wk }); }} />}
      {report && <WeekReportSheet date={report.monday ?? p.date} data={d} justPaid={report.just} onClose={() => setReport(null)} />}
      {moving && <MovePayoutSheet payout={moving} onClose={() => setMoving(null)} />}
      {reopening && <ReopenWeekSheet monday={w.range.from} onClose={() => setReopening(false)} />}
      {detailWeek && <WeekDetailSheet monday={detailWeek} d={d} onClose={() => setDetailWeek(null)} onShow={() => { p.setDate(detailWeek); setDetailWeek(null); window.scrollTo(0, 0); }} onReport={() => { setReport({ just: false, monday: detailWeek }); setDetailWeek(null); }} />}
      {cancelling && <CancelPayoutSheet payout={cancelling} onClose={() => setCancelling(null)} />}
      {contributing && <ContributionForm names={[...new Set((d.contributions ?? []).map((x) => x.givenBy))]} onClose={() => setContributing(false)} />}
      {cancelC && <CancelContributionSheet c={cancelC} onClose={() => setCancelC(null)} />}
      {receipt && <PrintDialog title="Reçu de versement" docs={[{ key: 'r', label: 'Reçu', build: () => payoutReceiptDoc(c, receipt, `du ${frDate(w.range.from + 'T12:00:00')} au ${frDate(w.range.to + 'T12:00:00')}`) }]} onClose={() => setReceipt(null)} />}
      {print && <PrintDialog title="Imprimer les versements" docs={[{ key: 'w', label: 'Semaine', build: doc }]} onClose={() => setPrint(false)} />}
    </div>
  );
}

function PayoutForm({ shown, d, names, onClose, onSaved }: { shown: string; d: CashData; names: string[]; onClose: () => void; onSaved?: (week: string) => void }) {
  const c = useCompany();
  const cur = c.currency;
  const me = useCurrentUser();
  // Comme TSENA-1 : on verse pour une semaine TERMINÉE ; par défaut la dernière semaine terminée pas encore versée.
  const todo = useMemo(() => unpaidWeeks(d), [d]);
  const thisWeek = mondayOf(ymd());
  const shownOk = weekFinished(shown) && weekSummary(shown, d).remaining > 0 && weekLockRecord(shown)?.status !== 'locked';
  const initial = shownOk ? shown : todo[0]?.monday ?? shown;
  const opts = [...new Set([initial, ...todo.map((t) => t.monday), ...(weekLockRecord(shown)?.status === 'locked' ? [] : [shown]), ...(weekLockRecord(thisWeek)?.status === 'locked' ? [] : [thisWeek])])].sort().reverse();
  const [week, setWeek] = useState(initial);
  const w = useMemo(() => weekSummary(week, d), [week, d]);
  const finished = weekFinished(week);
  const rest = Math.max(0, w.remaining);
  void names; void me;
  const [x, setX] = useState<PayoutInput>({ date: ymd(), time: nowTime(), amount: rest || null, note: '', from: 'admin', week });
  const [k, setK] = useState(0);
  const [early, setEarly] = useState(false);
  const [ok, setOk] = useState(false);
  const a = useAction();
  const pick = (m: string) => { setWeek(m); setEarly(false); const r = Math.max(0, weekSummary(m, d).remaining); setX({ ...x, week: m, amount: r || null }); setK(k + 1); };
  const n = x.amount ?? 0;
  const gap = n - rest;
  const dm = (v: string) => `${v.slice(8)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
  const label = (m: string) => { const t = todo.find((y) => y.monday === m); const wf = weekFinished(m); return `du ${dm(m)} au ${dm(addDays(m, 6))}${!wf ? ' — en cours, pas terminée' : t ? ` — reste ${money(t.remaining, cur)}` : ''}`; };
  return (
    <Sheet title="Versement de la semaine au grand patron" onClose={onClose}>
      <form className="stack" data-testid="payout-form" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
        if (!finished && !early) throw new Error('Cette semaine n’est pas terminée : cochez « Verser avant la fin de la semaine » pour confirmer, ou choisissez la semaine passée.');
        if (gap !== 0 && !x.note.trim()) throw new Error(gap < 0 ? 'Versement partiel : expliquez-le dans la remarque (par exemple « le reste mardi »).' : 'Le montant dépasse le reste à verser : expliquez l’écart dans la remarque.');
        if (!ok) throw new Error('Cochez la confirmation : détail vérifié et argent remis au patron.');
        await addPayout({ ...x, week, early: !finished && early }); toast('Versement enregistré'); onClose(); onSaved?.(week);
      }); }}>
        <Select label="Semaine payée (semaine des opérations)" data-testid="payout-week-select" value={week} onChange={(e) => pick(e.target.value)} options={opts.map((m) => ({ value: m, label: label(m) }))} />
        <Notice kind={finished ? 'info' : 'warn'}><span data-testid="payout-week">Semaine payée : <strong>du {frDate(week + 'T12:00:00')} au {frDate(addDays(week, 6) + 'T12:00:00')}</strong>. Le versement compte pour cette semaine même s’il est fait le lundi ou plus tard ; la date et l’heure ci-dessous sont gardées pour information.{!finished && <> <strong>Cette semaine n’est pas terminée.</strong></>}</span></Notice>
        {!finished && <label className="check" data-testid="payout-early"><input type="checkbox" checked={early} onChange={(e) => setEarly(e.target.checked)} /> Verser avant la fin de la semaine (je confirme ce choix)</label>}
        <div className="card-sub" data-testid="payout-steps">
          <h3 className="sub-title">1. Argent remis par la Gérante ({w.closedDays} clôture{w.closedDays > 1 ? 's' : ''})</h3>
          <div className="cash-table">
            <div className="ct-row"><span>Argent remis à l’Administrateur aux clôtures</span><strong className="num">{money(w.handed, cur)}</strong></div>
            {w.handedAdjust !== 0 && <div className="ct-row"><span>Monnaie du matin, apports et versements déjà passés par la caisse</span><strong className="num">{signed(-w.handedAdjust, cur)}</strong></div>}
            {(w.pending !== 0 || w.unclosed.length > 0) && <div className="ct-row"><span>Jours pas encore clôturés (provisoire)</span><strong className="num">{signed(w.pending, cur)}</strong></div>}
          </div>
          <h3 className="sub-title">2. Dépenses payées par l’Administrateur, déduites</h3>
          <div className="cash-table">
            {w.adminList.length === 0 ? <div className="ct-row"><span className="muted">Aucune dépense payée par l’Administrateur cette semaine.</span><strong className="num">0 Ar</strong></div>
              : w.adminList.map((e) => <div key={e.id} className="ct-row small"><span>· {e.date.slice(8)}/{e.date.slice(5, 7)} {e.categoryName}{e.description ? ` · ${e.description}` : ''}</span><span className="num">{signed(-e.total, cur)}</span></div>)}
            {w.adminIncome !== 0 && <div className="ct-row"><span>Recettes reçues par l’Administrateur</span><strong className="num">{signed(w.adminIncome, cur)}</strong></div>}
          </div>
          <h3 className="sub-title">3. À verser au grand patron</h3>
          <div className="cash-table">
            <div className="ct-row ct-total"><span>À verser</span><strong className="num" data-testid="pf-due">{money(w.due, cur)}</strong></div>
            {w.paid !== 0 && <div className="ct-row"><span>Déjà versé</span><strong className="num neg">{signed(-w.paid, cur)}</strong></div>}
            {w.contributed !== 0 && <div className="ct-row"><span>Apports du propriétaire</span><strong className="num">{signed(w.contributed, cur)}</strong></div>}
            <div className="ct-row ct-total"><span>Reste à verser</span><strong className="num" data-testid="pf-rest">{money(rest, cur)}</strong></div>
            <div className="ct-row"><span className="small muted">Bénéfice de la semaine (pour comparaison)</span><span className="num small">{money(w.result, cur)}</span></div>
          </div>
        </div>
        <MoneyField key={k} label="Montant versé (Ar)" value={x.amount} onChange={(v) => setX({ ...x, amount: v })} required autoFocus />
        {rest > 0 && <div className="chips"><button type="button" className="chip" onClick={() => { setX({ ...x, amount: rest }); setK(k + 1); }}>Tout le reste : {money(rest, cur)}</button></div>}
        {x.amount != null && gap !== 0 && <p className={`small ${gap < 0 ? 'neg' : 'pos'}`} data-testid="payout-gap">{gap < 0 ? `Versement partiel : il restera ${money(-gap, cur)} à verser. Expliquez-le dans la remarque.` : `Écart : ${money(gap, cur)} de plus que le reste à verser. Expliquez-le dans la remarque.`}</p>}
        <div className="grid2 tight">
          <TextInput label="Date" type="date" value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} required />
          <TextInput label="Heure" type="time" value={x.time} onChange={(e) => setX({ ...x, time: e.target.value })} required />
        </div>
        <Select label="Argent versé pris dans" value={x.from ?? 'admin'} onChange={(e) => setX({ ...x, from: e.target.value as 'cash' | 'admin' })} options={[{ value: 'admin', label: 'L’argent remis par la Gérante à l’Administrateur' }, { value: 'cash', label: 'La caisse du jour, directement' }]} />
        <TextInput label={gap !== 0 ? 'Remarque (obligatoire : expliquez l’écart)' : 'Remarque (facultatif)'} value={x.note} onChange={(e) => setX({ ...x, note: e.target.value })} placeholder="Ex. : le reste mardi" />
        <label className="check" data-testid="payout-confirm"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> Je confirme avoir vérifié le détail et remis {money(n, cur)} au patron.{gap >= 0 ? ' La semaine sera alors entièrement versée et verrouillée (plus aucune modification), dès que tous ses jours sont clôturés.' : ''}</label>
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" disabled={a.busy}>Enregistrer le versement</button></div>
      </form>
    </Sheet>
  );
}
function CancelPayoutSheet({ payout, onClose }: { payout: Payout; onClose: () => void }) {
  const c = useCompany();
  const [reason, setReason] = useState('');
  const a = useAction();
  return (
    <Sheet title="Annuler le versement" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await cancelPayout(payout.id, reason); toast('Versement annulé'); onClose(); }); }}>
        <p>Versement au grand patron de <strong>{money(payout.amount, c.currency)}</strong> du {frDate(payout.date + 'T12:00:00')} {payout.time}.</p>
        <TextInput label="Motif de l’annulation" value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus />
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Retour</button><button className="btn btn-primary danger-fill" disabled={a.busy}>Confirmer l’annulation</button></div>
      </form>
    </Sheet>
  );
}

/** Apport du propriétaire : argent mis dans la caisse (ni recette, ni charge). Date de caisse imposée depuis la Caisse du jour. */
export function ContributionForm({ date, names, onClose }: { date?: string; names: string[]; onClose: () => void }) {
  const [x, setX] = useState<ContributionInput>({ date: date ?? ymd(), time: nowTime(), amount: null, givenBy: names[0] ?? '', note: '' });
  const a = useAction();
  return (
    <Sheet title="Apport du propriétaire" onClose={onClose}>
      <form className="stack" data-testid="contribution-form" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await addContribution(x); toast(`Apport enregistré dans la caisse du ${frDate(x.date + 'T12:00:00')}`); onClose(); }); }}>
        <Notice kind="info">Argent que le propriétaire met dans la caisse pour aider au fonctionnement. Il augmente l’argent en caisse, mais ce n’est <strong>ni une recette ni une charge</strong> : le bénéfice ne change pas. Les achats payés avec cet argent se saisissent dans « Achats et dépenses ».</Notice>
        <div className="grid2 tight">
          <TextInput label="Date de caisse" type="date" value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} required disabled={!!date} />
          <TextInput label="Heure" type="time" value={x.time} onChange={(e) => setX({ ...x, time: e.target.value })} required />
        </div>
        <MoneyField label="Montant apporté (Ar)" value={x.amount} onChange={(v) => setX({ ...x, amount: v })} required autoFocus />
        <TextInput label="Apporté par" list="givers" value={x.givenBy} onChange={(e) => setX({ ...x, givenBy: e.target.value })} required placeholder="Ex. : M. Rakoto (propriétaire)" />
        <datalist id="givers">{names.map((n) => <option key={n} value={n} />)}</datalist>
        <TextInput label="Remarque (facultatif)" value={x.note} onChange={(e) => setX({ ...x, note: e.target.value })} placeholder="Ex. : pour payer le marché du matin" />
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" data-testid="contribution-save" disabled={a.busy}>Enregistrer l’apport</button></div>
      </form>
    </Sheet>
  );
}
function CancelContributionSheet({ c: x, onClose }: { c: Contribution; onClose: () => void }) {
  const c = useCompany();
  const [reason, setReason] = useState('');
  const a = useAction();
  return (
    <Sheet title="Annuler l’apport" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await cancelContribution(x.id, reason); toast('Apport annulé'); onClose(); }); }}>
        <p>Apport de <strong>{money(x.amount, c.currency)}</strong> du {frDate(x.date + 'T12:00:00')} par {x.givenBy}.</p>
        <TextInput label="Motif de l’annulation" value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus />
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Retour</button><button className="btn btn-primary danger-fill" disabled={a.busy}>Confirmer l’annulation</button></div>
      </form>
    </Sheet>
  );
}

/** Historique « Versements effectués » (comme TSENA-1) : une ligne par semaine versée, la plus récente en haut, filtre par mois. */
function PayoutHistory({ d, onOpen, current, todo, onPick }: { d: ReturnType<typeof useData>; onOpen: (monday: string) => void; current: string; todo: { monday: string; remaining: number; paid: number }[]; onPick: (monday: string) => void }) {
  const c = useCompany();
  const cur = c.currency;
  const [month, setMonth] = useState('');
  const settings = useTable('settings');
  const rows = useMemo(() => {
    const cancelled = new Set(d.payouts.filter((x) => x.cancelOf).map((x) => x.cancelOf));
    const weeks = [...new Set(d.payouts.filter((x) => !x.cancelOf && !cancelled.has(x.id)).map(payWeek))].sort().reverse();
    return weeks.map((monday) => {
      const w = weekSummary(monday, d);
      const valid = w.payouts.filter((x) => !cancelled.has(x.id)).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
      return { monday, w, last: valid[0], count: valid.length, handedBy: [...new Set(valid.map((x) => x.byName || '—'))].join(', '), state: weekPayState(w) };
    }).filter((r) => r.count > 0);
  }, [d.sales, d.expenses, d.payouts, d.closings, d.contributions]);
  void settings;
  const months = [...new Set(rows.map((r) => r.monday.slice(0, 7)))];
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const shown = rows.filter((r) => !month || r.monday.slice(0, 7) === month || addDays(r.monday, 6).slice(0, 7) === month);
  const dm = (x: string) => `${x.slice(8)}/${x.slice(5, 7)}/${x.slice(0, 4)}`;
  return (
    <Card title="Versements effectués" icon="wallet">
      <div className="row-between">
        <p className="small muted">Une ligne par semaine versée au grand patron, la plus récente en haut. Touchez une ligne pour le détail.</p>
        <Select label="Mois" value={month} onChange={(e) => setMonth(e.target.value)} options={[{ value: '', label: 'Tous les mois' }, ...months.map((m) => ({ value: m, label: `${MOIS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` }))]} />
      </div>
      {todo.length > 0 && <div className="stack-s" data-testid="unpaid-weeks"><p className="small"><strong>Semaines terminées pas encore entièrement versées :</strong></p>
        <div className="chips">{todo.map((t) => <button key={t.monday} type="button" className="chip" data-testid={`unpaid-${t.monday}`} onClick={() => onPick(t.monday)}>{t.monday.slice(8)}/{t.monday.slice(5, 7)} → {addDays(t.monday, 6).slice(8)}/{addDays(t.monday, 6).slice(5, 7)} · reste {money(t.remaining, cur)}{t.paid > 0 ? ' (partiel)' : ''}</button>)}</div></div>}
      {shown.length === 0 ? <div className="empty">Aucun versement enregistré{month ? ' ce mois-ci' : ''}.</div> : (
        <div className="table-wrap"><table className="t history" data-testid="payout-history">
          <thead><tr><th>Semaine</th><th>Versé le</th><th className="r">Montant versé</th><th>Saisi par</th><th className="r">Bénéfice de la semaine</th><th className="r">Reste</th><th>Statut</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.monday} data-testid={`ph-${r.monday}`} className={`wd-row ${r.monday === current ? 'ph-current' : ''}`} tabIndex={0} role="button" onClick={() => onOpen(r.monday)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(r.monday); } }}>
              <td data-label="Semaine"><strong>du {dm(r.monday).slice(0, 5)} au {dm(addDays(r.monday, 6))}</strong> <span className="ct-go" aria-hidden>›</span></td>
              <td data-label="Versé le">{r.last ? `${dm(r.last.date)} ${r.last.time}` : '—'}{r.count > 1 && <div className="small muted">{r.count} versements</div>}</td>
              <td className="r num" data-label="Montant versé"><strong>{money(r.w.paid, cur)}</strong></td>
              <td data-label="Saisi par" className="small muted">{r.handedBy}</td>
              <td className={`r num ${r.w.result < 0 ? 'neg' : ''}`} data-label="Bénéfice de la semaine">{money(r.w.result, cur)}</td>
              <td className="r num" data-label="Reste">{r.w.remaining > 0 ? money(r.w.remaining, cur) : r.w.remaining < 0 ? `trop versé ${money(-r.w.remaining, cur)}` : '—'}</td>
              <td data-label="Statut">{r.state === 'paid' ? <Badge kind="ok">Versé</Badge> : <Badge kind="warn">Partiel</Badge>}{(() => { const lk = weekLockRecord(r.monday); return lk?.status === 'locked' ? <div className="small muted">🔒 verrouillée</div> : lk?.reopenedAt ? <div className="small muted">rouverte</div> : null; })()}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

/** Détail d'une semaine de l'historique : 7 jours, dépenses de l'Administrateur, rapprochement ; Imprimer, Renvoyer sur WhatsApp. */
function WeekDetailSheet({ monday, d, onClose, onShow, onReport }: { monday: string; d: ReturnType<typeof useData>; onClose: () => void; onShow: () => void; onReport: () => void }) {
  const c = useCompany();
  const cur = c.currency;
  const w = weekSummary(monday, d), days = weekDays(monday, d, ymd()), reco = weekReconcile(monday, d, w);
  const lock = weekLockRecord(monday);
  const [print, setPrint] = useState(false);
  const dm = (x: string) => `${x.slice(8)}/${x.slice(5, 7)}`;
  return (
    <Sheet title={`Semaine du ${dm(monday)} au ${dm(addDays(monday, 6))}/${addDays(monday, 6).slice(0, 4)}`} onClose={onClose}>
      <div className="stack" data-testid="week-detail">
        {lock?.status === 'locked' ? <Notice kind="ok">Semaine entièrement versée et verrouillée{lock.lockedAt ? ` le ${frDateTime(lock.lockedAt)}` : ''}.</Notice> : weekPayState(w) === 'partial' ? <Notice kind="warn">Versement partiel : reste {money(w.remaining, cur)} à verser.</Notice> : null}
        <div className="table-wrap"><table className="t week-mini">
          <thead><tr><th>Jour</th><th>Clôture</th><th className="r">Ventes</th><th className="r">Dépenses caisse</th><th className="r">Remis</th></tr></thead>
          <tbody>{days.map((x, i) => <tr key={x.date}><td>{DAYS[i].slice(0, 3)} {dm(x.date)}</td><td className="small">{x.status === 'closed' ? `${x.closedBy ?? ''}${x.closedAt ? ' à ' + hm(x.closedAt) : ''}` : x.future ? 'à venir' : x.activity ? 'non clôturé' : '—'}</td><td className="r num">{money(x.sales, cur)}</td><td className="r num">{x.cashExpenses ? signed(-x.cashExpenses, cur) : '—'}</td><td className="r num">{x.handed != null ? money(x.handed, cur) : '—'}</td></tr>)}</tbody>
          <tfoot><tr><td>Total</td><td></td><td className="r num">{money(w.sales, cur)}</td><td className="r num">{signed(-w.cashExpenses, cur)}</td><td className="r num">{money(w.handed, cur)}</td></tr></tfoot>
        </table></div>
        <div className="cash-table">
          <div className="ct-row"><span>Argent remis par la Gérante</span><strong className="num">{money(w.handed, cur)}</strong></div>
          {w.handedAdjust !== 0 && <div className="ct-row"><span>Monnaie du matin, apports et versements déjà passés par la caisse</span><strong className="num">{signed(-w.handedAdjust, cur)}</strong></div>}
          {w.pending !== 0 && <div className="ct-row"><span>Jours pas encore clôturés</span><strong className="num">{signed(w.pending, cur)}</strong></div>}
          <div className="ct-row"><span>Dépenses payées par l’Administrateur</span><strong className="num neg">{signed(-w.adminExpenses, cur)}</strong></div>
          {w.adminList.map((e) => <div key={e.id} className="ct-row small"><span>· {dm(e.date)} {e.categoryName}{e.description ? ` · ${e.description}` : ''}</span><span className="num">{money(e.total, cur)}</span></div>)}
          <div className="ct-row ct-total"><span>À verser au grand patron</span><strong className="num">{money(w.due, cur)}</strong></div>
          <div className="ct-row"><span>Versé</span><strong className="num">{money(w.paid, cur)}</strong></div>
          <div className="ct-row"><span>{w.remaining >= 0 ? 'Reste' : 'Trop versé'}</span><strong className="num">{money(Math.abs(w.remaining), cur)}</strong></div>
          <div className={`ct-row ct-total ${w.result >= 0 ? 'ct-ok' : 'ct-bad'}`}><span>Bénéfice de la semaine</span><strong className="num" data-testid="wdet-result">{money(w.result, cur)}</strong></div>
        </div>
        <div className="cash-table reco">
          <div className="ct-row"><span><strong>Rapprochement</strong> : {reco.lines.length ? `différence ${signed(w.result - w.due, cur)}` : 'À verser = Bénéfice'}</span><span>{reco.ok ? <Badge kind="ok">vérifié</Badge> : <Badge kind="err">à vérifier</Badge>}</span></div>
          {reco.lines.map((l) => <div key={l.key} className="ct-row small"><span>{l.label}</span><span className="num">{signed(l.amount, cur)}</span></div>)}
        </div>
        <div className="row-wrap">
          <button type="button" className="btn btn-ghost" data-testid="wdet-print" onClick={() => setPrint(true)}><Icon name="printer" /> Imprimer</button>
          <button type="button" className="btn btn-wa" data-testid="wdet-whatsapp" onClick={onReport}><Icon name="send" /> Renvoyer sur WhatsApp</button>
          <button type="button" className="btn btn-ghost" data-testid="wdet-show" onClick={onShow}>Afficher cette semaine</button>
        </div>
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Fermer</button></div>
      </div>
      {print && <PrintDialog title="Imprimer la semaine" docs={[{ key: 'w', label: 'Semaine', build: () => weekDoc(c, monday, d) }]} onClose={() => setPrint(false)} />}
    </Sheet>
  );
}

/** Rattacher un versement à une autre semaine (ex. versement du lundi pour la semaine précédente). */
function MovePayoutSheet({ payout, onClose }: { payout: Payout; onClose: () => void }) {
  const cur0 = payWeek(payout);
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(mondayOf(payout.date), -7 * i));
  const [to, setTo] = useState(weeks.find((x) => x !== cur0) ?? cur0);
  const a = useAction();
  const lab = (m: string) => `du ${frDate(m + 'T12:00:00')} au ${frDate(addDays(m, 6) + 'T12:00:00')}`;
  return (
    <Sheet title="Changer la semaine du versement" onClose={onClose}>
      <form className="stack" data-testid="move-payout" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await movePayoutWeek(payout.id, to); toast(`Versement rattaché à la semaine ${lab(to)}`); onClose(); }); }}>
        <p>Versement du {frDate(payout.date + 'T12:00:00')} · compte aujourd’hui pour la semaine {lab(cur0)}.</p>
        <Select label="Semaine payée" value={to} onChange={(e) => setTo(e.target.value)} options={weeks.map((m) => ({ value: m, label: lab(m) + (m === cur0 ? ' (actuelle)' : '') }))} />
        <p className="small muted">La date du versement ne change pas. La modification est notée au journal.</p>
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Retour</button><button className="btn btn-primary" data-testid="move-payout-save" disabled={a.busy || to === cur0}>Rattacher</button></div>
      </form>
    </Sheet>
  );
}

/** Rouvrir une semaine versée et verrouillée : Super Administrateur, motif obligatoire (journal). */
function ReopenWeekSheet({ monday, onClose }: { monday: string; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const a = useAction();
  return (
    <Sheet title="Rouvrir la semaine versée" onClose={onClose}>
      <form className="stack" data-testid="reopen-week" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await reopenWeek(monday, reason); toast('Semaine rouverte (noté au journal)'); onClose(); }); }}>
        <Notice kind="warn">Semaine du {frDate(monday + 'T12:00:00')} au {frDate(addDays(monday, 6) + 'T12:00:00')}. Après correction, il faudra renvoyer le rapport de la semaine au patron.</Notice>
        <TextInput label="Motif de la réouverture" value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus placeholder="Ex. : achat de viande oublié" />
        {a.error && <div className="field-error" role="alert">{a.error}</div>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Retour</button><button className="btn btn-primary danger-fill" disabled={a.busy}>Rouvrir la semaine</button></div>
      </form>
    </Sheet>
  );
}
