import { useMemo, useRef, useState } from 'react';
import { daysBetween, type AssetValue, type ISODate } from '../../engine/index.js';
import { date, money } from '../format.js';

interface Props {
  values: readonly AssetValue[];
  /** Purchase price, drawn as the first point when the date is known. */
  original: { date: ISODate | null; value: number };
  today: ISODate;
  /** Show the trade-in line (vehicles). */
  tradeIn: boolean;
}

const W = 1000;
const H = 240;
const PAD = { top: 14, right: 14, bottom: 24, left: 56 };

function tickLabel(cents: number): string {
  const d = Math.abs(cents) / 100;
  if (d >= 1000) return `$${Number((d / 1000).toFixed(d >= 10_000 ? 0 : 1))}k`;
  return `$${Math.round(d)}`;
}

function niceScale(min: number, max: number, ticks = 4): { lo: number; hi: number; step: number } {
  const raw = (max - min) / ticks || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((f) => f * mag >= raw) ?? 10) * mag;
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}

interface Point {
  date: ISODate;
  value: number;
  tradeIn: number | null;
  source: string;
  mileage: number | null;
}

/**
 * The asset's recorded values over time, on a real date axis (entries are
 * months apart, not evenly spaced). One line for the value equity uses and,
 * for vehicles, one for the trade-in value.
 */
export function ValueChart({ values, original, today, tradeIn: showTradeIn }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const points: Point[] = useMemo(() => {
    const list: Point[] = values.map((v) => ({
      date: v.date,
      value: v.value,
      tradeIn: typeof v.tradeInValue === 'number' ? v.tradeInValue : null,
      source: v.source,
      mileage: typeof v.mileage === 'number' ? v.mileage : null,
    }));
    if (original.date && !list.some((p) => p.date <= original.date!)) {
      list.push({ date: original.date, value: original.value, tradeIn: null, source: 'Purchase price', mileage: null });
    }
    return list.sort((a, b) => a.date.localeCompare(b.date));
  }, [values, original]);

  const geo = useMemo(() => {
    if (!points.length) return null;
    const start = points[0]!.date;
    const end = points.at(-1)!.date > today ? points.at(-1)!.date : today;
    const span = Math.max(1, daysBetween(start, end));
    const all = points.flatMap((p) => (showTradeIn && p.tradeIn !== null ? [p.value, p.tradeIn] : [p.value]));
    const { lo, hi, step } = niceScale(Math.min(...all) * 0.9, Math.max(...all));
    const x = (d: ISODate) => PAD.left + (daysBetween(start, d) / span) * (W - PAD.left - PAD.right);
    const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD.top - PAD.bottom);
    const line = (ps: { date: ISODate; v: number }[]) => ps.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    const ticks: number[] = [];
    for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t);
    const firstYear = Number(start.slice(0, 4));
    const lastYear = Number(end.slice(0, 4));
    const every = Math.max(1, Math.ceil((lastYear - firstYear + 1) / 6));
    const years: { label: string; at: number }[] = [];
    for (let yr = firstYear + 1; yr <= lastYear; yr += every) years.push({ label: String(yr), at: x(`${yr}-01-01` as ISODate) });
    if (!years.length) years.push({ label: String(firstYear), at: x(start) });
    const trade = points.filter((p) => p.tradeIn !== null).map((p) => ({ date: p.date, v: p.tradeIn! }));
    return {
      x,
      y,
      ticks,
      years,
      value: line(points.map((p) => ({ date: p.date, v: p.value }))),
      trade: showTradeIn && trade.length ? line(trade) : '',
      today: x(today),
    };
  }, [points, today, showTradeIn]);

  if (!geo || points.length < 2) {
    return <div className="mt-empty">Add a value to see how it changes over time.</div>;
  }

  const onMove = (e: React.PointerEvent) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return;
    const sx = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(geo.x(points[i]!.date) - sx) < Math.abs(geo.x(points[best]!.date) - sx)) best = i;
    setHover(best);
  };
  const h = hover !== null ? points[hover] : undefined;
  const hasTrade = !!geo.trade;

  return (
    <>
      <div className="mt-chart-wrap">
        <svg ref={svgRef} className="mt-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Value over time" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {geo.ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={geo.y(t)} y2={geo.y(t)} />
              <text className="axis amount" x={PAD.left - 8} y={geo.y(t) + 4} textAnchor="end">
                {tickLabel(t)}
              </text>
            </g>
          ))}
          {geo.years.map((yr) => (
            <text key={yr.label} className="axis" x={yr.at} y={H - 6} textAnchor="middle">
              {yr.label}
            </text>
          ))}
          <line className="today" x1={geo.today} x2={geo.today} y1={PAD.top} y2={H - PAD.bottom} />
          <path className="line" d={geo.value} />
          {hasTrade && <path className="line trade" d={geo.trade} />}
          {points.map((p) => (
            <circle key={`v${p.date}${p.value}`} className="dot" cx={geo.x(p.date)} cy={geo.y(p.value)} r={3.5} />
          ))}
          {hasTrade &&
            points
              .filter((p) => p.tradeIn !== null)
              .map((p) => <circle key={`t${p.date}${p.tradeIn}`} className="dot trade" cx={geo.x(p.date)} cy={geo.y(p.tradeIn!)} r={3.5} />)}
          {h && <line className="cross" x1={geo.x(h.date)} x2={geo.x(h.date)} y1={PAD.top} y2={H - PAD.bottom} />}
        </svg>
        {h && (
          <div className="mt-tip" style={{ left: `${(geo.x(h.date) / W) * 100}%`, top: `${(geo.y(h.value) / H) * 100}%` }}>
            <b>{money(h.value)}</b>
            {h.tradeIn !== null && <b className="mt-tip-trade">Trade-in {money(h.tradeIn)}</b>}
            {date(h.date)} · {h.source}
            {h.mileage !== null ? ` · ${h.mileage.toLocaleString('en-US')} mi` : ''}
          </div>
        )}
      </div>
      <div className="mt-row mt-kpi-note" style={{ marginTop: 8, gap: 16 }}>
        <span className="mt-key">
          <i className="sw" /> {showTradeIn ? 'Value (private party or appraisal)' : 'Value'}
        </span>
        {hasTrade && (
          <span className="mt-key">
            <i className="sw trade" /> Trade-in
          </span>
        )}
        <span className="mt-key">
          <i className="sw today" /> Today
        </span>
      </div>
    </>
  );
}
