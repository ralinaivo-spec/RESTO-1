// Les 3 lignes du bénéfice (1.8.8), les mêmes partout : selon ventes saisies, écarts de caisse, bénéfice réel (en gras).
import { PROFIT_LABELS } from '../lib/cash';
import { money } from '../lib/format';

export interface ProfitFigures { result: number; gaps: number; realResult: number; closedDays: number }
const signed = (n: number, cur: string) => (n > 0 ? '+' : '') + money(n, cur);
const closedText = (n: number) => (n === 0 ? 'aucun jour clôturé' : `${n} jour${n > 1 ? 's' : ''} clôturé${n > 1 ? 's' : ''}`);

export function ProfitLines({ x, cur, testid, gapsLabel = PROFIT_LABELS.gaps }: { x: ProfitFigures; cur: string; testid: string; gapsLabel?: string }) {
  return (
    <>
      <div className="ct-row"><span>{PROFIT_LABELS.entered}</span><strong className={`num ${x.result < 0 ? 'neg' : ''}`} data-testid={`${testid}-entered`}>{money(x.result, cur)}</strong></div>
      <div className="ct-row"><span>{gapsLabel}<span className="small muted"> · {closedText(x.closedDays)}</span></span><strong className={`num ${x.gaps < 0 ? 'neg' : ''}`} data-testid={`${testid}-gaps`}>{signed(x.gaps, cur)}</strong></div>
      <div className={`ct-row ct-total ${x.realResult >= 0 ? 'ct-ok' : 'ct-bad'}`}><span>{PROFIT_LABELS.real}</span><strong className="num" data-testid={`${testid}-real`}>{money(x.realResult, cur)}</strong></div>
    </>
  );
}

/** Chiffre principal (tuile) : le bénéfice réel, avec son calcul en dessous. */
export function ProfitKpi({ x, cur, testid, suffix = '' }: { x: ProfitFigures; cur: string; testid: string; suffix?: string }) {
  return (
    <div className={`kpi ${x.realResult >= 0 ? 'kpi-ok' : 'kpi-bad'}`}><span>{x.realResult >= 0 ? PROFIT_LABELS.real : 'Perte réelle'}{suffix}</span><strong data-testid={testid}>{money(x.realResult, cur)}</strong>
      <small className="muted" data-testid={`${testid}-parts`}>selon ventes saisies {money(x.result, cur)} · écarts de caisse {signed(x.gaps, cur)}</small></div>
  );
}
