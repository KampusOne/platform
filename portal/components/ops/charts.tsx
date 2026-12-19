"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { formatCompact, formatDate, formatNumber } from "./format";

// Neutral series carry explicit labels and values in every legend.
export const CHART_COLORS = { brand: "#161616", blue: "#535353", green: "#868686", amber: "#b5b5b5" } as const;
const ORDER = [CHART_COLORS.brand, CHART_COLORS.blue, CHART_COLORS.green, CHART_COLORS.amber];

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setWidth(Math.max(0, Math.floor(node.getBoundingClientRect().width)));
    queueMicrotask(update);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function niceMax(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * power >= value) ?? 10;
  return step * power;
}

export type TrendSeries = { label: string; color?: string; points: { x: string; y: number }[] };

/** One shared y-axis only. Crosshair and tooltip on hover or keyboard focus; a table view below. */
export function TrendChart({ series, height = 220, format = formatNumber, area = true, label }: { series: TrendSeries[]; height?: number; format?: (v: number) => string; area?: boolean; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gradientId = useId().replace(/:/g, "");
  const xs = series[0]?.points.map((p) => p.x) ?? [];
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.y))));
  const pad = { top: 12, right: 12, bottom: 26, left: 40 };
  const innerW = Math.max(10, width - pad.left - pad.right), innerH = height - pad.top - pad.bottom;
  const x = (i: number) => pad.left + (xs.length <= 1 ? innerW / 2 : (i / (xs.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 2, max];
  if (!xs.length) return <p className="ops-empty-inline">No data in this period yet.</p>;
  const labelIdx = [...new Set([0, Math.floor((xs.length - 1) / 2), xs.length - 1])];
  return (
    <figure className="ops-chart" aria-label={label}>
      <div ref={ref} className="ops-chart__plot" style={{ height }}
        onMouseLeave={() => setActive(null)}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const rel = event.clientX - box.left - pad.left;
          setActive(Math.max(0, Math.min(xs.length - 1, Math.round((rel / innerW) * (xs.length - 1)))));
        }}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") setActive((i) => Math.min(xs.length - 1, (i ?? -1) + 1));
          if (event.key === "ArrowLeft") setActive((i) => Math.max(0, (i ?? xs.length) - 1));
          if (event.key === "Escape") setActive(null);
        }}
        onBlur={() => setActive(null)}
        role="img"
        aria-label={`${label}. Use left and right arrow keys to read each day.`}>
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            <defs>
              <linearGradient id={`fill-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={series[0]?.color ?? ORDER[0]} stopOpacity="0.22" />
                <stop offset="1" stopColor={series[0]?.color ?? ORDER[0]} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="ops-gridline" />
                <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" className="ops-axis">{formatCompact(t)}</text>
              </g>
            ))}
            {labelIdx.map((i) => (
              <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : i === xs.length - 1 ? "end" : "middle"} className="ops-axis">{formatDate(xs[i]).replace(/ \d{4}$/, "")}</text>
            ))}
            {series.map((s, si) => {
              const color = s.color ?? ORDER[si % ORDER.length];
              const line = s.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
              return (
                <g key={s.label}>
                  {area && si === 0 && <path d={`${line}L${x(s.points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={`url(#fill-${gradientId})`} />}
                  <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                </g>
              );
            })}
            {active !== null && (
              <g>
                <line x1={x(active)} x2={x(active)} y1={pad.top} y2={pad.top + innerH} className="ops-crosshair" />
                {series.map((s, si) => (
                  <circle key={s.label} cx={x(active)} cy={y(s.points[active]?.y ?? 0)} r={4.5} fill={s.color ?? ORDER[si % ORDER.length]} stroke="#fff" strokeWidth={2} />
                ))}
              </g>
            )}
          </svg>
        )}
        {active !== null && width > 0 && xs[active] && (
          <div className="ops-tooltip" style={{ left: Math.min(width - 150, Math.max(0, x(active) - 70)), top: 0 }} role="status">
            <strong>{formatDate(xs[active])}</strong>
            {series.map((s, si) => (
              <span key={s.label}><i style={{ background: s.color ?? ORDER[si % ORDER.length] }} />{s.label}<b>{format(s.points[active]?.y ?? 0)}</b></span>
            ))}
          </div>
        )}
      </div>
      {series.length > 1 && <Legend items={series.map((s, si) => ({ label: s.label, color: s.color ?? ORDER[si % ORDER.length] }))} />}
      <TableView caption={label} head={["Day", ...series.map((s) => s.label)]} rows={xs.map((day, i) => [formatDate(day), ...series.map((s) => format(s.points[i]?.y ?? 0))])} />
    </figure>
  );
}

export function BarChart({ points, color = CHART_COLORS.blue, height = 200, format = formatNumber, label }: { points: { label: string; value: number; title?: string }[]; color?: string; height?: number; format?: (v: number) => string; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  if (!points.length) return <p className="ops-empty-inline">No data in this period yet.</p>;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const pad = { top: 10, bottom: 24, left: 36, right: 6 };
  const innerW = Math.max(10, width - pad.left - pad.right), innerH = height - pad.top - pad.bottom;
  const slot = innerW / points.length, barW = Math.min(28, Math.max(slot * 0.6, slot - 2));
  const labelIdx = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);
  return (
    <figure className="ops-chart" aria-label={label}>
      <div ref={ref} className="ops-chart__plot" style={{ height }} onMouseLeave={() => setActive(null)} onBlur={() => setActive(null)} tabIndex={0} role="img" aria-label={label}
        onKeyDown={e => {
          if (e.key === "ArrowRight") setActive(i => Math.min(points.length - 1, (i ?? -1) + 1));
          if (e.key === "ArrowLeft") setActive(i => Math.max(0, (i ?? points.length) - 1));
          if (e.key === "Escape") setActive(null);
        }}>
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {[0, max / 2, max].map((t) => (
              <g key={t}>
                <line x1={pad.left} x2={width - pad.right} y1={pad.top + innerH - (t / max) * innerH} y2={pad.top + innerH - (t / max) * innerH} className="ops-gridline" />
                <text x={pad.left - 8} y={pad.top + innerH - (t / max) * innerH + 4} textAnchor="end" className="ops-axis">{formatCompact(t)}</text>
              </g>
            ))}
            {points.map((p, i) => {
              const h = Math.max(p.value > 0 ? 2 : 0, (p.value / max) * innerH);
              const bx = pad.left + i * slot + (slot - barW) / 2, by = pad.top + innerH - h;
              // Rounding by more than half a narrow bar makes its top cross itself.
              const radius = Math.min(4, barW / 2, h / 2);
              return (
                <g key={p.label + i} onMouseEnter={() => setActive(i)}>
                  <rect x={pad.left + i * slot} y={pad.top} width={slot} height={innerH} fill="transparent" />
                  <path d={h > 4 ? `M${bx},${by + h}V${by + radius}Q${bx},${by} ${bx + radius},${by}H${bx + barW - radius}Q${bx + barW},${by} ${bx + barW},${by + radius}V${by + h}Z` : `M${bx},${by + h}V${by}H${bx + barW}V${by + h}Z`} fill={color} opacity={active === null || active === i ? 1 : 0.45} />
                  {labelIdx.has(i) && <text x={bx + barW / 2} y={height - 6} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} className="ops-axis">{p.label}</text>}
                </g>
              );
            })}
          </svg>
        )}
        {active !== null && width > 0 && points[active] && (
          <div className="ops-tooltip" style={{ left: Math.min(width - 150, Math.max(0, pad.left + active * slot - 60)), top: 0 }} role="status">
            <strong>{points[active]!.title ?? points[active]!.label}</strong>
            <span><i style={{ background: color }} />{label}<b>{format(points[active]!.value)}</b></span>
          </div>
        )}
      </div>
      <TableView caption={label} head={["Period", "Value"]} rows={points.map((p) => [p.title ?? p.label, format(p.value)])} />
    </figure>
  );
}

export function DonutChart({ slices, label, centerLabel }: { slices: { label: string; value: number }[]; label: string; centerLabel?: string }) {
  const visible = slices.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  const folded = visible.length > 4 ? [...visible.slice(0, 3), { label: "Other", value: visible.slice(3).reduce((n, s) => n + s.value, 0) }] : visible;
  const total = folded.reduce((n, s) => n + s.value, 0);
  const [active, setActive] = useState<number | null>(null);
  if (!total) return <p className="ops-empty-inline">No data in this period yet.</p>;
  const r = 52, c = 2 * Math.PI * r;
  // Arc start positions are computed up front so rendering never mutates a variable.
  const starts = folded.map((_, i) => folded.slice(0, i).reduce((sum, s) => sum + (s.value / total) * c, 0));
  return (
    <figure className="ops-donut" aria-label={label}>
      <svg viewBox="0 0 140 140" width="140" height="140" aria-hidden="true">
        <circle cx="70" cy="70" r={r} fill="none" stroke="#f1f1f1" strokeWidth="16" />
        {folded.map((s, i) => {
          const length = (s.value / total) * c, gap = folded.length > 1 ? 2 : 0;
          return <circle key={s.label} cx="70" cy="70" r={r} fill="none" stroke={s.label === "Other" ? "#b5b5b5" : ORDER[i % ORDER.length]} strokeWidth={active === i ? 19 : 16} strokeDasharray={`${Math.max(0, length - gap)} ${c}`} strokeDashoffset={-(starts[i] ?? 0)} transform="rotate(-90 70 70)" onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} />;
        })}
        <text x="70" y="68" textAnchor="middle" className="ops-donut__value">{active === null || !folded[active] ? formatCompact(total) : `${Math.round((folded[active]!.value / total) * 100)}%`}</text>
        <text x="70" y="86" textAnchor="middle" className="ops-donut__label">{active === null || !folded[active] ? centerLabel ?? "total" : folded[active]!.label.slice(0, 14)}</text>
      </svg>
      <Legend items={folded.map((s, i) => ({ label: s.label, color: s.label === "Other" ? "#b5b5b5" : ORDER[i % ORDER.length], value: `${formatNumber(s.value)} · ${Math.round((s.value / total) * 100)}%` }))} vertical />
    </figure>
  );
}

export function HBarList({ rows, color = CHART_COLORS.brand, format = formatNumber, limit = 6 }: { rows: { label: string; value: number }[]; color?: string; format?: (v: number) => string; limit?: number }) {
  const visible = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value).slice(0, limit);
  const max = Math.max(1, ...visible.map((r) => r.value));
  if (!visible.length) return <p className="ops-empty-inline">Nothing recorded yet.</p>;
  return (
    <ul className="ops-hbars">
      {visible.map((r) => (
        <li key={r.label}>
          <span className="ops-hbars__label" title={r.label}>{r.label}</span>
          <span className="ops-hbars__track"><span style={{ width: `${(r.value / max) * 100}%`, background: color }} /></span>
          <b>{format(r.value)}</b>
        </li>
      ))}
    </ul>
  );
}

export function Sparkline({ values, color = CHART_COLORS.brand, width = 96, height = 32 }: { values: number[]; color?: string; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values), min = Math.min(0, ...values);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * (width - 4) + 2).toFixed(1)},${(height - 3 - ((v - min) / (max - min || 1)) * (height - 6)).toFixed(1)}`);
  return (
    <svg preserveAspectRatio="none" className="ops-sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline vectorEffect="non-scaling-stroke" points={pts.join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ProgressBar({ value, tone = "brand", label }: { value: number; tone?: "brand" | "blue" | "green" | "light"; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className={`ops-progress ops-progress--${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Legend({ items, vertical = false }: { items: { label: string; color: string; value?: string }[]; vertical?: boolean }) {
  return (
    <ul className={`ops-legend ${vertical ? "ops-legend--vertical" : ""}`}>
      {items.map((item) => (
        <li key={item.label}><i style={{ background: item.color }} aria-hidden="true" /><span>{item.label}</span>{item.value && <b>{item.value}</b>}</li>
      ))}
    </ul>
  );
}

export function TableView({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <details className="ops-tableview">
      <summary>View as table</summary>
      <div className="ops-tableview__scroll">
        <table>
          <caption className="sr-only">{caption}</caption>
          <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}
