// Choix d'une période : jour, semaine (lundi → dimanche), mois, année ou période libre (du … au …), avec les flèches précédent / suivant.
import { addDays, daysIncl, periodLabel, PERIODS, rangeOf, shift, type PeriodKind, type Range } from '../lib/period';
import { ymd } from '../lib/format';
import { useState } from 'react';
import { Segmented } from './kit';

export type PickKind = PeriodKind | 'free';
const fr = (d: string) => d.split('-').reverse().join('/');

export function usePeriod(initial: PickKind = 'day', initialDate?: string) {
  const [kind, setKind] = useState<PickKind>(initial);
  const [date, setDate] = useState(initialDate ?? ymd());
  const [free, setFree] = useState<Range>(() => rangeOf('week', initialDate ?? ymd()));
  const range: Range = kind === 'free' ? free : rangeOf(kind, date);
  const label = kind === 'free' ? (free.from === free.to ? fr(free.from) : `du ${fr(free.from)} au ${fr(free.to)}`) : periodLabel(kind, date);
  return { kind, setKind, date, setDate, free, setFree, range, label };
}

export function PeriodPicker({ p, kinds = ['day', 'week', 'month', 'year'] }: { p: ReturnType<typeof usePeriod>; kinds?: PickKind[] }) {
  const opts = [...PERIODS, { value: 'free' as const, label: 'Libre' }].filter((x) => kinds.includes(x.value));
  const moveFree = (n: -1 | 1) => { const len = daysIncl(p.free.from, p.free.to); p.setFree({ from: addDays(p.free.from, n * len), to: addDays(p.free.to, n * len) }); };
  return (
    <div className="period">
      {kinds.length > 1 && <Segmented label="Période" value={p.kind} onChange={(k) => { if (k === 'free' && p.kind !== 'free') p.setFree(rangeOf(p.kind as PeriodKind, p.date)); p.setKind(k); }} options={opts} />}
      {p.kind === 'free' ? (
        <div className="period-nav period-free">
          <button type="button" className="icon-btn" aria-label="Période précédente" onClick={() => moveFree(-1)}>‹</button>
          <input className="input" type="date" aria-label="Du" data-testid="period-from" value={p.free.from} onChange={(e) => e.target.value && p.setFree({ from: e.target.value, to: e.target.value > p.free.to ? e.target.value : p.free.to })} />
          <span className="muted">au</span>
          <input className="input" type="date" aria-label="Au" data-testid="period-to" value={p.free.to} onChange={(e) => e.target.value && p.setFree({ from: e.target.value < p.free.from ? e.target.value : p.free.from, to: e.target.value })} />
          <button type="button" className="icon-btn" aria-label="Période suivante" onClick={() => moveFree(1)}>›</button>
        </div>
      ) : (
        <div className="period-nav">
          <button type="button" className="icon-btn" aria-label="Période précédente" onClick={() => p.setDate(shift(p.kind as PeriodKind, p.date, -1))}>‹</button>
          <input className="input" type="date" aria-label="Date" value={p.date} onChange={(e) => e.target.value && p.setDate(e.target.value)} />
          <button type="button" className="icon-btn" aria-label="Période suivante" onClick={() => p.setDate(shift(p.kind as PeriodKind, p.date, 1))}>›</button>
          {p.date !== ymd() && <button type="button" className="link" onClick={() => p.setDate(ymd())}>Aujourd’hui</button>}
        </div>
      )}
      <div className="period-label" data-testid="period-label">{p.label}</div>
    </div>
  );
}
