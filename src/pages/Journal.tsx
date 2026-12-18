// Journal d'activité (qui a fait quoi, quand) et journal des connexions. Rien ne s'y efface.
import { idsOf } from '../lib/userMergePlan';
import { useMemo, useState } from 'react';
import { AUDIT_LABELS, type AuditEntry, type LoginLog, type User } from '../lib/auth';
import { useTable } from '../lib/db';
import { frDateTime, ymd } from '../lib/format';
import { toCsv } from '../lib/csv';
import { perm } from '../lib/permissions';
import { reviewAudit, useCan } from '../lib/auth';
import { blindDetail } from '../lib/cash';
import { Icon } from '../ui/icons';
import { Badge, Notice, download, Select, TextInput, toast } from '../ui/kit';

type Tab = 'audit' | 'logins';
const LEVEL: Record<string, { label: string; kind: 'err' | 'warn' | 'muted' }> = { high: { label: 'Important', kind: 'err' }, medium: { label: 'Moyen', kind: 'warn' }, low: { label: 'Simple', kind: 'muted' } };

function inRange(at: string, from: string, to: string) {
  const d = ymd(new Date(at));
  return (!from || d >= from) && (!to || d <= to);
}

/** Ouvre le journal déjà filtré (ex. « Voir ses connexions » depuis la fiche d'un utilisateur). */
export function openJournal(o: { tab?: Tab; who?: string; review?: string }) { sessionStorage.setItem('journalOpen', JSON.stringify(o)); location.hash = '/journal'; }
function takeOpen(): { tab?: Tab; who?: string; review?: string } { try { const v = JSON.parse(sessionStorage.getItem('journalOpen') || '{}'); sessionStorage.removeItem('journalOpen'); return v; } catch { return {}; } }

const REVIEW: Record<string, { label: string; kind: 'err' | 'warn' | 'ok' }> = { todo: { label: 'À vérifier', kind: 'warn' }, ok: { label: 'Vérifiée', kind: 'ok' }, suspect: { label: 'Suspecte', kind: 'err' } };

/** Actions de la caisse et des ventes (journal de la Gérante). */
export const isDayCashAction = (action: string) => /^(sale|cash)\./.test(action) || action === 'report.whatsapp';

export function JournalPage() {
  const [init] = useState(takeOpen);
  const [tab, setTab] = useState<Tab>(init.tab ?? 'audit');
  const [review, setReview] = useState(init.review ?? '');
  const can = useCan();
  const users = useTable<User>('users');
  const audit = useTable<AuditEntry>('audit');
  const logins = useTable<LoginLog>('logins');
  const [who, setWho] = useState(init.who ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('');
  const [limit, setLimit] = useState(100);

  // Sans « tout le journal » (Gérante) : seulement la caisse et les ventes du jour, sans les connexions.
  const full = can('audit.all');
  const today = ymd();
  const whoIds = useMemo(() => idsOf(users.find((u) => u.id === who)), [users, who]);
  // 1.8.6 : comptage à l'aveugle, sans le droit « voir le solde attendu » les clôtures sont notées sans théorique ni écart.
  const blind = !can('cash.expected');
  const auditRows = useMemo(() => audit
    .map((a) => (blind && /^cash\.(close|fix)$/.test(a.action) ? { ...a, details: blindDetail(a.details) } : a))
    .filter((a) => full || (ymd(new Date(a.at)) === today && isDayCashAction(a.action)))
    .filter((a) => (!who || whoIds.includes(a.userId ?? '')) && inRange(a.at, from, to) && (!level || a.level === level) && (!review || (a as any).review === review))
    .filter((a) => !q || (a.details + ' ' + (AUDIT_LABELS[a.action] ?? a.action)).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.at.localeCompare(a.at)), [audit, who, whoIds, from, to, q, level, review, full, today, blind]);
  const loginRows = useMemo(() => logins
    .filter((l) => (!who || whoIds.includes(l.userId ?? '')) && inRange(l.at, from, to))
    .filter((l) => !q || (l.username + ' ' + (l.reason ?? '') + ' ' + (l.deviceName ?? '')).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.at.localeCompare(a.at)), [logins, who, whoIds, from, to, q]);

  const exportCsv = () => {
    if (tab === 'audit') download(toCsv([['Date', 'Utilisateur', 'Action', 'Détail', 'Niveau'], ...auditRows.map((a) => [frDateTime(a.at), a.userName ?? '', AUDIT_LABELS[a.action] ?? a.action, a.details, LEVEL[a.level]?.label ?? ''])]), `journal-activite-${ymd()}.csv`);
    else download(toCsv([['Date', "Nom d'utilisateur", 'Résultat', 'Motif', 'Appareil'], ...loginRows.map((l) => [frDateTime(l.at), l.username, l.ok ? 'Réussie' : 'Refusée', l.reason ?? '', l.deviceName ?? ''])]), `journal-connexions-${ymd()}.csv`);
  };

  return (
    <div className="page">
      <header className="page-head"><h1>Journal</h1><p className="muted">Toutes les actions et connexions sont notées automatiquement. Le journal ne peut pas être modifié.</p></header>
      {!full && <Notice kind="info"><span data-testid="journal-restricted">Vous voyez le journal de la caisse et des ventes d’aujourd’hui. Le journal complet est réservé à l’Administrateur.</span></Notice>}
      {full && <nav className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'audit'} className={tab === 'audit' ? 'on' : ''} onClick={() => setTab('audit')}><Icon name="info" size={18} /> Activité</button>
        <button role="tab" aria-selected={tab === 'logins'} className={tab === 'logins' ? 'on' : ''} onClick={() => setTab('logins')}><Icon name="key" size={18} /> Connexions</button>
      </nav>}
      <div className="toolbar">
        <Select label="Utilisateur" value={who} onChange={(e) => setWho(e.target.value)} options={[{ value: '', label: 'Tout le monde' }, ...users.filter((u) => !u.mergedInto).map((u) => ({ value: u.id, label: u.fullName }))]} />
        {full && <TextInput label="Du" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
        {full && <TextInput label="Au" type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
        {tab === 'audit' && <Select label="Niveau" value={level} onChange={(e) => setLevel(e.target.value)} options={[{ value: '', label: 'Tous' }, { value: 'high', label: 'Important' }, { value: 'medium', label: 'Moyen' }, { value: 'low', label: 'Simple' }]} />}
        {tab === 'audit' && <Select label="Vérification" value={review} onChange={(e) => setReview(e.target.value)} options={[{ value: '', label: 'Toutes' }, { value: 'todo', label: 'À vérifier' }, { value: 'suspect', label: 'Suspectes' }, { value: 'ok', label: 'Vérifiées' }]} />}
        <TextInput label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {can(perm('audit', 'export')) && full && <div><button className="btn btn-ghost" onClick={exportCsv}><Icon name="download" /> Exporter (CSV)</button></div>}

      {tab === 'audit' || !full ? (
        <div className="table-wrap"><table className="t" data-testid="audit-table">
          <thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Détail</th><th>Niveau</th><th>Vérification</th></tr></thead>
          <tbody>
            {auditRows.length === 0 && <tr><td colSpan={6} className="empty">Aucune ligne.</td></tr>}
            {auditRows.slice(0, limit).map((a) => <tr key={a.id}><td style={{ whiteSpace: 'nowrap' }}>{frDateTime(a.at)}</td><td>{a.userName ?? '—'}</td><td>{AUDIT_LABELS[a.action] ?? a.action}</td><td>{a.details}</td><td><Badge kind={LEVEL[a.level]?.kind ?? 'muted'}>{LEVEL[a.level]?.label ?? a.level}</Badge></td><td><ReviewCell a={a as any} canReview={can(perm('audit', 'validate'))} /></td></tr>)}
          </tbody>
        </table></div>
      ) : (
        <div className="table-wrap"><table className="t" data-testid="logins-table">
          <thead><tr><th>Date</th><th>Nom d'utilisateur</th><th>Résultat</th><th>Motif</th><th>Appareil</th></tr></thead>
          <tbody>
            {loginRows.length === 0 && <tr><td colSpan={5} className="empty">Aucune ligne.</td></tr>}
            {loginRows.slice(0, limit).map((l) => <tr key={l.id}><td style={{ whiteSpace: 'nowrap' }}>{frDateTime(l.at)}</td><td>{l.username}</td><td>{l.ok ? <Badge kind="ok">Réussie</Badge> : <Badge kind="err">Refusée</Badge>}</td><td>{l.reason ?? ''}</td><td>{l.deviceName ?? ''}</td></tr>)}
          </tbody>
        </table></div>
      )}
      {(tab === 'audit' ? auditRows.length : loginRows.length) > limit && <div><button className="btn btn-ghost" onClick={() => setLimit(limit + 200)}>Afficher plus</button></div>}
    </div>
  );
}

/** Action importante : à vérifier par un administrateur (« Vérifiée » ou « Suspecte »), comme dans TSENA-1. */
function ReviewCell({ a, canReview }: { a: AuditEntry & { review?: string; reviewBy?: string; reviewAt?: string }; canReview: boolean }) {
  if (!a.review) return null;
  const r = REVIEW[a.review];
  if (a.review === 'todo' && canReview) return (
    <div className="row-wrap review-cell">
      <button className="btn btn-ghost btn-sm" onClick={async () => { await reviewAudit(a.id, 'ok'); toast('Action marquée vérifiée'); }}>Vérifiée</button>
      <button className="btn btn-ghost btn-sm" onClick={async () => { await reviewAudit(a.id, 'suspect'); toast('Action marquée suspecte'); }}>Suspecte</button>
    </div>
  );
  return <span><Badge kind={r?.kind ?? 'warn'}>{r?.label ?? a.review}</Badge>{a.reviewBy && <span className="small muted"> {a.reviewBy}{a.reviewAt ? `, ${frDateTime(a.reviewAt)}` : ''}</span>}</span>;
}
