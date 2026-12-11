// Notifications à l'écran (reprise de TSENA-1) : bandeau en haut des pages (les plus importantes), cloche avec le
// nombre, et page « Notifications » avec la liste complète (actives, reportées, masquées).
import { useEffect, useState } from 'react';
import { LEVEL_LABEL, SNOOZE_H, hideNotif, hiddenNotifs, snooze, snoozeTomorrow, unhideNotif, unsnooze, useNotifications, type Notif } from '../lib/notify';
import { useMeta } from '../lib/db';
import { Icon } from './icons';

function useTick() { const [, set] = useState(0); useEffect(() => { const t = setInterval(() => set((x) => x + 1), 60_000); return () => clearInterval(t); }, []); }

const when = (iso: string) => {
  const d = new Date(iso); const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

function Item({ n, full }: { n: Notif & { until?: string }; full?: boolean }) {
  const [menu, setMenu] = useState(false);
  return (
    <div className={`notif notif-${n.level} ${n.until ? 'is-snoozed' : ''}`} data-testid="notif">
      <Icon name={n.level === 'info' ? 'info' : n.level === 'urgent' ? 'alert' : 'bell'} />
      <div className="notif-main">
        <strong className="notif-title">{n.title}</strong>
        {n.text && <span className="small notif-text">{n.text}</span>}
        {n.until && <span className="small muted">Reportée — revient {when(n.until)}</span>}
        {full && menu && !n.until && (
          <div className="row notif-snooze">
            <button className="btn btn-ghost btn-sm" onClick={() => { snooze(n.id, 1); setMenu(false); }}>Dans 1 h</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { snooze(n.id, 3); setMenu(false); }}>Dans 3 h</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { snooze(n.id, 'today'); setMenu(false); }}>Pas aujourd’hui</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { snoozeTomorrow(n.id); setMenu(false); }}>Demain 8 h</button>
          </div>
        )}
      </div>
      <div className="notif-actions">
        {n.href && <a className="btn btn-ghost btn-sm" href={n.href}>Ouvrir</a>}
        {n.until ? <button className="btn btn-ghost btn-sm" onClick={() => unsnooze(n.id)}>Réafficher</button> : full ? <>
          <button className="btn btn-ghost btn-sm" aria-expanded={menu} onClick={() => setMenu(!menu)}>Plus tard</button>
          <button className="btn btn-ghost btn-sm" onClick={() => hideNotif(n)} title="Masquée tant que le problème reste le même">Ne plus afficher</button>
        </> : <button className="icon-btn" aria-label={`Masquer pour l’instant (revient dans ${SNOOZE_H[n.level]} h)`} title={`Revient dans ${SNOOZE_H[n.level]} h`} onClick={() => snooze(n.id, SNOOZE_H[n.level])}><Icon name="close" /></button>}
      </div>
    </div>
  );
}

/** Bandeau en haut des pages : au plus 3 notifications (1 sur téléphone), les autres dans la cloche. */
export function NotifBar() {
  useTick();
  const list = useNotifications().filter((n) => !n.until);
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 600px)').matches);
  useEffect(() => { const m = matchMedia('(max-width: 600px)'); const f = () => setNarrow(m.matches); m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f); }, []);
  if (!list.length || location.hash.startsWith('#/notifications')) return null;
  const max = narrow ? 1 : 3;
  return (
    <div className="notif-bar" role="status" data-testid="notif-bar">
      {list.slice(0, max).map((n) => <Item key={n.id} n={n} />)}
      {list.length > max && <a className="small muted notif-more" href="#/notifications"><Icon name="bell" size={14} /> + {list.length - max} autre(s) notification(s) : tout voir</a>}
    </div>
  );
}

/** Cloche avec le nombre de notifications actives : ouvre la page Notifications. */
export function NotifBell() {
  useTick();
  const active = useNotifications().filter((n) => !n.until);
  return (
    <a className="bell" href="#/notifications" aria-label={`Notifications (${active.length})`} data-testid="notif-bell">
      <Icon name="bell" />{active.length > 0 && <span className={`bell-count ${active.some((n) => n.level === 'urgent') ? 'is-urgent' : ''}`}>{active.length}</span>}
    </a>
  );
}

export function useNotifCount() { return useNotifications().filter((n) => !n.until).length; }

/** Page « Notifications » : consulter, reporter, masquer, réafficher. */
export function NotificationsPage() {
  useTick();
  const all = useNotifications();
  useMeta('notifHidden', {});
  const hidden = Object.entries(hiddenNotifs()).sort((a, b) => b[1].at.localeCompare(a[1].at));
  const active = all.filter((n) => !n.until), later = all.filter((n) => n.until);
  const [showHidden, setShowHidden] = useState(false);
  return (
    <div className="page">
      <div className="page-head">
        <h1>Notifications</h1>
        <p className="muted">Un problème réglé disparaît tout seul. « Plus tard » la fait revenir à l’heure choisie. « Ne plus afficher » la masque tant que le problème reste le même.</p>
      </div>
      {active.length === 0 && <div className="card"><p className="muted">Rien à signaler pour l’instant.</p></div>}
      {(['urgent', 'important', 'info'] as const).map((lv) => active.some((n) => n.level === lv) && (
        <section key={lv} className="stack-s"><h2 className="h3">{LEVEL_LABEL[lv]} <span className="small muted">({active.filter((n) => n.level === lv).length})</span></h2>
          {active.filter((n) => n.level === lv).map((n) => <Item key={n.id} n={n} full />)}
        </section>
      ))}
      {later.length > 0 && <section className="stack-s"><h2 className="h3">Reportées <span className="small muted">({later.length})</span></h2>{later.map((n) => <Item key={n.id} n={n} full />)}</section>}
      {hidden.length > 0 && (
        <section className="stack-s">
          <button className="btn btn-ghost btn-sm" onClick={() => setShowHidden(!showHidden)}>{showHidden ? 'Cacher' : 'Voir'} les notifications masquées ({hidden.length})</button>
          {showHidden && hidden.map(([sig, h]) => (
            <div key={sig} className="notif notif-info"><div className="notif-main"><strong>{h.title}</strong><span className="small muted">Masquée {when(h.at)}</span></div>
              <button className="btn btn-ghost btn-sm" onClick={() => unhideNotif(sig)}>Réafficher</button></div>
          ))}
        </section>
      )}
    </div>
  );
}
