// Caisse du jour : petite fenêtre de détail d'une ligne (lecture seule). Rien n'est modifié ici.
import { useState } from 'react';
import { useCan } from '../lib/auth';
import { frDate, money } from '../lib/format';
import { perm } from '../lib/permissions';
import { saleTicketDoc, summaryDoc } from '../lib/print';
import { cancelMap, type Sale } from '../lib/sales';
import { useCompany } from '../lib/settings';
import type { CashDetail } from '../lib/cash';
import { Icon } from '../ui/icons';
import { Notice, Sheet } from '../ui/kit';
import { PrintDialog, TicketView } from '../ui/print';

const sign = (n: number, cur: string) => (n < 0 ? '−' : n > 0 ? '+' : '') + money(Math.abs(n), cur);

export function CashDetailSheet({ detail, date, sales, onClose }: { detail: CashDetail; date: string; sales: Sale[]; onClose: () => void }) {
  const c = useCompany();
  const cur = c.currency;
  const [print, setPrint] = useState(false);
  const [ticket, setTicket] = useState<Sale | null>(null);
  const day = frDate(date + 'T12:00:00');
  const calc = detail.kind === 'theoretical';
  const doc = () => summaryDoc(c, 'CAISSE DU JOUR', `${day} - ${detail.title}`, [
    { title: detail.title, rows: detail.empty ? [['Aucun mouvement', money(0, cur)]] : detail.items.map((x) => [calc ? x.title : `${x.title}${x.sub ? ' - ' + x.sub : ''}${x.lines ? ' - ' + x.lines : ''}`, calc && x.key === 'r0' ? money(x.amount, cur) : sign(x.amount, cur)] as [string, string]) },
    ...(detail.byItem?.length ? [{ title: 'Total par plat', rows: detail.byItem.map((b) => [`${b.qty} × ${b.name}`, money(b.total, cur)] as [string, string]) }] : []),
    { title: 'Total', rows: [[detail.totalLabel, calc || detail.kind === 'opening' ? money(detail.total, cur) : sign(detail.total, cur)]] },
  ]);
  if (ticket) return <TicketReadSheet sale={ticket} cancelled={cancelMap(sales).get(ticket.id)} onClose={() => setTicket(null)} />;
  return (
    <Sheet title={`${detail.title} · ${day}`} onClose={onClose}>
      <div className="cash-detail" data-testid="cash-detail">
        {detail.intro && <p className="small muted">{detail.intro}</p>}
        {detail.empty ? <p className="cd-empty" data-testid="cash-detail-empty">Aucun mouvement</p> : (
          <div className={`list cd-list ${calc ? 'cd-calc' : ''}`}>
            {detail.items.map((x) => {
              const body = <>
                <div className="li-main"><div className="li-title">{x.title}</div>
                  {x.sub && <div className="li-sub">{x.sub}</div>}
                  {x.lines && <div className="li-sub cd-lines">{x.lines}</div>}</div>
                <strong className={`num ${x.amount < 0 ? 'neg' : ''}`}>{calc && x.key === 'r0' ? money(x.amount, cur) : x.saleId || detail.kind === 'opening' ? money(x.amount, cur) : sign(x.amount, cur)}</strong>
              </>;
              const s = x.saleId ? sales.find((y) => y.id === x.saleId) : undefined;
              return s
                ? <button key={x.key} type="button" className="list-item cd-item" data-testid="cash-detail-item" onClick={() => setTicket(s)}>{body}<span className="cd-go" aria-hidden="true">›</span></button>
                : <div key={x.key} className="list-item static cd-item" data-testid="cash-detail-item">{body}</div>;
            })}
          </div>
        )}
        {!!detail.byItem?.length && (
          <div className="cd-byitem" data-testid="cash-detail-byitem">
            <h3>Total par plat</h3>
            {detail.byItem.map((b) => <div key={b.name} className="ct-row"><span>{b.qty} × {b.name}</span><strong className="num">{money(b.total, cur)}</strong></div>)}
          </div>
        )}
        <div className="ct-row ct-total cd-total" data-testid="cash-detail-total"><span>{detail.totalLabel}</span><strong className="num">{calc || detail.kind === 'opening' || detail.total >= 0 ? money(detail.total, cur) : sign(detail.total, cur)}</strong></div>
        <div className="row-end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Fermer</button>
          <button type="button" className="btn btn-primary" data-testid="cash-detail-print" onClick={() => setPrint(true)}><Icon name="printer" /> Imprimer</button>
        </div>
      </div>
      {print && <PrintDialog title={`Imprimer : ${detail.title}`} docs={[{ key: 'd', label: detail.title, build: doc }]} onClose={() => setPrint(false)} />}
    </Sheet>
  );
}

/** Ticket en lecture seule, avec réimpression (duplicata). */
function TicketReadSheet({ sale, cancelled, onClose }: { sale: Sale; cancelled?: Sale; onClose: () => void }) {
  const c = useCompany();
  const can = useCan();
  const [print, setPrint] = useState(false);
  const doc = saleTicketDoc({ ...sale, cancelled: cancelled ? { at: cancelled.at, reason: cancelled.reason ?? '', byName: cancelled.authorizedByName } : undefined }, c, { duplicate: true });
  return (
    <Sheet title={`Ticket ${sale.number}`} onClose={onClose}>
      <div data-testid="cash-ticket">
        {cancelled && <Notice kind="error">Vente annulée · motif : {cancelled.reason}</Notice>}
        <TicketView doc={doc} paper={c.ticket.paper === 58 ? '58' : '80'} />
        <div className="row-end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Retour au détail</button>
          {can(perm('sales', 'print')) && <button type="button" className="btn btn-primary" data-testid="cash-ticket-reprint" onClick={() => setPrint(true)}><Icon name="printer" /> Réimprimer</button>}
        </div>
      </div>
      {print && <PrintDialog title="Réimprimer (duplicata)" docs={[{ key: 't', label: 'Duplicata', build: () => doc }]} onClose={() => setPrint(false)} />}
    </Sheet>
  );
}
