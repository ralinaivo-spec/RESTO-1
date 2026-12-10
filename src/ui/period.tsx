// Choix d'une période : jour, semaine (lundi → dimanche), mois ou année, avec les flèches précédent / suivant.
import { periodLabel, PERIODS, rangeOf, shift, type PeriodKind, type Range } from '../lib/period';
import { ymd } from '../lib/format';
import { useState } from 'react';
import { Segmented } from './kit';

export function usePeriod(initial: PeriodKind = 'day') {
  const [kind, setKind] = useState<PeriodKind>(initial);
  const [date, setDate] = useState(ymd());
  const range: Range = rangeOf(kind, date);
  return { kind, setKind, date, setDate, range, label: periodLabel(kind, date) };
}

export function PeriodPicker({ p, kinds = ['day', 'week', 'month', 'year'] }: { p: ReturnType<typeof usePeriod>; kinds?: PeriodKind[] }) {
  return (
    <div className="period">
      {kinds.length > 1 && <Segmented label="Période" value={p.kind} onChange={p.setKind} options={PERIODS.filter((x) => kinds.includes(x.value))} />}
      <div className="period-nav">
        <button type="button" className="icon-btn" aria-label="Période précédente" onClick={() => p.setDate(shift(p.kind, p.date, -1))}>‹</button>
        <input className="input" type="date" aria-label="Date" value={p.date} onChange={(e) => e.target.value && p.setDate(e.target.value)} />
        <button type="button" className="icon-btn" aria-label="Période suivante" onClick={() => p.setDate(shift(p.kind, p.date, 1))}>›</button>
        {p.date !== ymd() && <button type="button" className="link" onClick={() => p.setDate(ymd())}>Aujourd’hui</button>}
      </div>
      <div className="period-label" data-testid="period-label">{p.label}</div>
    </div>
  );
}
