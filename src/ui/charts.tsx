// Graphiques simples en SVG, sans bibliothèque : barres groupées (ventes / charges) et barres horizontales.
// Barres fines (24 px max), bout arrondi de 4 px, ligne de base commune, grille discrète, info-bulle au survol.
import { useEffect, useRef, useState } from 'react';
import { groupDigits, money } from '../lib/format';

export interface Series { name: string; color: string }
const compact = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M`;
  if (a >= 1e3) return `${Math.round(n / 1e3)} k`;
  return String(n);
};
function niceMax(v: number) {
  if (v <= 0) return 1000;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
/** Barre négative (perte) : sous la ligne de base, bout arrondi en bas. */
const barDown = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y}V${y + h - r}Q${x},${y + h} ${x + r},${y + h}H${x + w - r}Q${x + w},${y + h} ${x + w},${y + h - r}V${y}Z`;
};
/** Bar vertical : bout arrondi en haut, carré sur la ligne de base. */
const barPath = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

export function BarChart({ data, series, height = 240, title, currency = 'Ar' }: { data: { label: string; values: number[] }[]; series: Series[]; height?: number; title: string; currency?: string }) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 48, r: 8, t: 10, b: 26 };
  const iw = w - pad.l - pad.r, ih = height - pad.t - pad.b;
  const max = niceMax(Math.max(0, ...data.flatMap((d) => d.values)));
  const band = iw / Math.max(1, data.length);
  const gap = 2;
  const bw = Math.max(2, Math.min(24, (band * 0.7 - gap * (series.length - 1)) / series.length));
  const groupW = bw * series.length + gap * (series.length - 1);
  // Une perte descend sous la ligne de base : l'échelle ajoute autant de graduations négatives que nécessaire.
  const low = Math.min(0, ...data.flatMap((d) => d.values));
  const step = Math.max(max, niceMax(-low)) / 4;
  const up = Math.ceil(Math.max(0, ...data.flatMap((d) => d.values)) / step) || 1, down = Math.ceil(-low / step);
  const top = low < 0 ? up * step : max, min = low < 0 ? -down * step : 0;
  const y = (v: number) => pad.t + ((top - v) / (top - min)) * ih;
  const ticks = low < 0 ? Array.from({ length: up + down + 1 }, (_, i) => (i - down) * step) : [0, 0.25, 0.5, 0.75, 1].map((k) => k * max);
  const every = Math.ceil(data.length / Math.max(1, Math.floor(iw / 44)));
  const h = hover != null ? data[hover] : null;
  return (
    <figure className="chart" aria-label={title}>
      {series.length > 1 && (
        <div className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>
      )}
      <div ref={ref} className="chart-box" onMouseLeave={() => setHover(null)}>
        <svg width={w} height={height} role="img" aria-label={title}>
          {ticks.map((t) => <g key={t}><line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} className="grid" /><text x={pad.l - 6} y={y(t) + 4} className="tick" textAnchor="end">{compact(t)}</text></g>)}
          {data.map((d, i) => {
            const x0 = pad.l + i * band + (band - groupW) / 2;
            return (
              <g key={i}>
                {hover === i && <rect x={pad.l + i * band} y={pad.t} width={band} height={ih} className="band-hover" />}
                {d.values.map((v, k) => v > 0 && <path key={k} d={barPath(x0 + k * (bw + gap), y(v), bw, y(0) - y(v))} fill={series[k].color} />)}
                {d.values.map((v, k) => v < 0 && <path key={'n' + k} d={barDown(x0 + k * (bw + gap), y(0), bw, y(v) - y(0))} fill={series[k].color} />)}
                {i % every === 0 && <text x={pad.l + i * band + band / 2} y={height - 8} className="tick" textAnchor="middle">{d.label}</text>}
                <rect x={pad.l + i * band} y={pad.t} width={band} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              </g>
            );
          })}
          <line x1={pad.l} x2={w - pad.r} y1={y(0)} y2={y(0)} className="axis" pointerEvents="none" />
        </svg>
        {h && hover != null && (
          <div className="tooltip" style={{ left: Math.min(w - 170, Math.max(0, pad.l + hover * band + band / 2 - 80)), top: 4 }}>
            <strong>{h.label}</strong>
            {series.map((s, k) => <div key={s.name}><i style={{ background: s.color }} />{s.name} : <b>{money(h.values[k], currency)}</b></div>)}
          </div>
        )}
      </div>
    </figure>
  );
}

/** Barres horizontales (ex. menus les plus vendus) : libellé, barre, montant écrit. */
export function HBars({ rows, color, currency = 'Ar', title }: { rows: { label: string; value: number; sub?: string }[]; color: string; currency?: string; title: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="hbars" role="list" aria-label={title}>
      {rows.map((r) => (
        <div key={r.label} className="hbar" role="listitem" title={`${r.label} : ${groupDigits(r.value)} ${currency}`}>
          <span className="hb-label">{r.label}{r.sub && <small className="muted"> {r.sub}</small>}</span>
          <span className="hb-track"><span className="hb-fill" style={{ width: `${(Math.max(0, r.value) / max) * 100}%`, background: color }} /></span>
          <span className="hb-val num">{groupDigits(r.value)} {currency}</span>
        </div>
      ))}
    </div>
  );
}
