"use client";
import Link from "next/link";
import { useCallback, useId, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { count, minutes, money, percent, short } from "./format";
import { Icon } from "./icons";

export type ChartUnit = "naira" | "count" | "minutes";
/** `open` marks a day that is not over yet. */
export type Point = { label: string; values: number[]; open?: boolean };
export type Series = { name: string; color?: 1 | 2 | 3 | 4 | 5 };
const paint = (series: Series, index: number) => `var(--s${series.color ?? Math.min(index + 1, 5)})`;
export const say = (value: number, unit: ChartUnit = "count") => unit === "naira" ? money(value) : unit === "minutes" ? minutes(value) : count(value);
const tick = (value: number, unit: ChartUnit) => unit === "naira" ? `₦${short(value / 100)}` : short(value);

/** Clean steps: 0, 5, 10 or 0, 20K, 40K. Never fractions of a person. */
function steps(top: number, unit: ChartUnit) {
  const scale = unit === "naira" ? 100 : 1, most = Math.max(top / scale, 4), raw = most / 4, size = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max([1, 2, 2.5, 5, 10].map((by) => by * size).find((value) => value >= raw)!, 1), whole = step < 10 ? Math.ceil(step) : step;
  const list = [0]; while (list.at(-1)! < most) list.push(list.at(-1)! + whole);
  return list.map((value) => value * scale);
}
/** Drawn at its real width, so text and lines keep their size on every screen. */
function useWidth() {
  const [width, setWidth] = useState(0);
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

export function Chart({ title, note, side, head, rows, children }: { title: string; note?: ReactNode; side?: ReactNode; head: string[]; rows: (string | number)[][]; children: ReactNode }) {
  const [table, setTable] = useState(false);
  return <figure className="d-chart"><div className="d-chart__head"><figcaption><h3>{title}</h3>{note ? <p>{note}</p> : null}</figcaption><span className="d-row">{side}{rows.length ? <button type="button" className="d-btn d-btn--small d-btn--square d-btn--plain" aria-pressed={table} aria-label={table ? `Show ${title} as a chart` : `Show ${title} as a table`} title={table ? "Show the chart" : "Show the numbers"} onClick={() => setTable(!table)}><Icon name={table ? "growth" : "table"} size={18} /></button> : null}</span></div>
    {table ? <div className="d-tablebox" style={{ maxHeight: 320, overflowY: "auto" }}><table className="d-table"><thead><tr>{head.map((cell, index) => <th key={cell} scope="col" className={index ? "end" : undefined}>{cell}</th>)}</tr></thead><tbody>{rows.map((row, line) => <tr key={line}>{row.map((cell, index) => <td key={index} className={index ? "end" : undefined}>{cell}</td>)}</tr>)}</tbody></table></div> : children}
  </figure>;
}
export function Key({ series }: { series: Series[] }) { return <ul className="d-key">{series.map((item, index) => <li key={item.name}><i style={{ background: paint(item, index) }} />{item.name}</li>)}</ul>; }

/** Change over time: a line with a light fill, or columns when each day stands alone. */
export function Trend({ title, note, points, series, unit = "count", kind = "line", height = 200, side }: { title: string; note?: ReactNode; points: Point[]; series: Series[]; unit?: ChartUnit; kind?: "line" | "bar"; height?: number; side?: ReactNode }) {
  const [box, width] = useWidth(), [at, setAt] = useState<number | null>(null), name = useId();
  const total = series.map((_, index) => points.reduce((sum, point) => sum + (point.values[index] ?? 0), 0));
  const rows = points.map((point) => [point.label, ...series.map((_, index) => say(point.values[index] ?? 0, unit))]);
  const ticks = steps(Math.max(0, ...points.flatMap((point) => point.values)), unit), top = ticks.at(-1)!, left = Math.max(...ticks.map((value) => tick(value, unit).length)) * 7 + 12;
  const plot = { x: left, y: 8, w: Math.max(10, width - left - 8), h: height - 34 }, slot = plot.w / Math.max(points.length, 1);
  const x = (index: number) => kind === "bar" || points.length < 2 ? plot.x + slot * (index + .5) : plot.x + plot.w * index / (points.length - 1);
  const y = (value: number) => plot.y + plot.h * (1 - value / top), every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plot.w / 84))));
  const near = (event: PointerEvent<SVGSVGElement>) => { const seen = event.currentTarget.getBoundingClientRect(), place = event.clientX - seen.left; setAt(Math.max(0, Math.min(points.length - 1, kind === "bar" || points.length < 2 ? Math.floor((place - plot.x) / slot) : Math.round((place - plot.x) / plot.w * (points.length - 1))))); };
  const keys = (event: KeyboardEvent<SVGSVGElement>) => { const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key]; if (move) { event.preventDefault(); setAt(Math.max(0, Math.min(points.length - 1, (at ?? (move > 0 ? -1 : points.length)) + move))); } if (event.key === "Escape") setAt(null); };
  const shown = at === null ? undefined : points[at], bar = Math.min(24, Math.max(2, (slot - 4) / series.length - 2));
  return <Chart title={title} note={note} side={side} head={["Day", ...series.map((item) => item.name)]} rows={rows}>
    {series.length > 1 ? <Key series={series} /> : null}
    <div className="d-chart__plot" ref={box} style={{ height }}>{width > 0 ? <svg width={width} height={height} role="img" tabIndex={0} aria-label={`${title}. ${series.map((item, index) => `${item.name}: ${say(total[index]!, unit)} in total`).join(". ")}. Use the arrow keys to read each point.`} onPointerMove={near} onPointerDown={near} onPointerLeave={() => setAt(null)} onKeyDown={keys} onBlur={() => setAt(null)}>
      {ticks.map((value) => <g key={value}><line x1={plot.x} x2={plot.x + plot.w} y1={y(value)} y2={y(value)} stroke={value ? "var(--rule)" : "var(--rule-2)"} /><text x={plot.x - 8} y={y(value) + 4} textAnchor="end">{tick(value, unit)}</text></g>)}
      {points.map((point, index) => index % every === 0 && (index + every <= points.length || index === points.length - 1) ? <text key={index} x={x(index)} y={height - 6} textAnchor={index === 0 && kind === "line" ? "start" : index === points.length - 1 && kind === "line" ? "end" : "middle"}>{point.label}</text> : null)}
      {at !== null && kind === "line" ? <line x1={x(at)} x2={x(at)} y1={plot.y} y2={plot.y + plot.h} stroke="var(--ink-3)" /> : null}
      {series.map((item, line) => { const color = paint(item, line);
        if (kind === "bar") return <g key={item.name} fill={color}>{points.map((point, index) => { const value = point.values[line] ?? 0, high = plot.y + plot.h - y(value), start = x(index) - (bar + 2) * series.length / 2 + line * (bar + 2) + 1, round = Math.min(4, bar / 2, high); return value > 0 ? <path key={index} opacity={(at === null || at === index ? 1 : .45) * (point.open ? .5 : 1)} d={`M${start},${plot.y + plot.h}v${-(high - round)}q0,${-round} ${round},${-round}h${bar - 2 * round}q${round},0 ${round},${round}v${high - round}z`} /> : null; })}</g>;
        const spot = (index: number) => `${x(index).toFixed(1)},${y(points[index]?.values[line] ?? 0).toFixed(1)}`, sure = points.at(-1)?.open ? points.length - 1 : points.length, path = points.slice(0, sure).map((_, index) => `${index ? "L" : "M"}${spot(index)}`).join("");
        return <g key={item.name}>{series.length === 1 && sure > 1 ? <path d={`${path}L${x(sure - 1)},${plot.y + plot.h}L${x(0)},${plot.y + plot.h}Z`} fill={color} opacity={.1} /> : null}<path id={`${name}-${line}`} d={path} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />{sure < points.length && sure > 0 ? <path d={`M${spot(sure - 1)}L${spot(sure)}`} fill="none" stroke={color} strokeWidth={2} strokeDasharray="2 5" strokeLinecap="round" /> : null}{(at === null ? sure ? [sure - 1] : [] : [at]).map((index) => <circle key={index} cx={x(index)} cy={y(points[index]!.values[line] ?? 0)} r={4.5} fill={color} stroke="var(--paper)" strokeWidth={2} />)}</g>; })}
    </svg> : null}
      {shown && at !== null ? <div className="d-tip" style={x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }}><em>{shown.label}{shown.open ? ", so far" : ""}</em>{series.map((item, index) => <span key={item.name}><i style={{ background: paint(item, index) }} /><b>{say(shown.values[index] ?? 0, unit)}</b> <em>{item.name}</em></span>)}</div> : null}</div>
  </Chart>;
}

export type Ranked = { label: string; value: number; note?: string; href?: string };
/** Who or what leads. One colour, because length already carries the size. */
export function Ranking({ title, note, items, unit = "count", most = 8, keep, empty = "Nothing recorded for this period.", side }: { title: string; note?: ReactNode; items: Ranked[]; unit?: ChartUnit; most?: number; /** Leave the order as given, for steps such as distance. */ keep?: boolean; empty?: string; side?: ReactNode }) {
  const [all, setAll] = useState(false), list = keep ? items : [...items].sort((a, b) => b.value - a.value), top = Math.max(1, ...list.map((item) => item.value)), seen = all ? list : list.slice(0, most);
  return <Chart title={title} note={note} side={side} head={["Name", unit === "naira" ? "Amount" : unit === "minutes" ? "Time" : "Count"]} rows={list.map((item) => [item.label, say(item.value, unit)])}>
    {seen.length ? <ol className="d-rank">{seen.map((item, index) => <li key={`${item.label}-${index}`}><div className="d-rank__top"><span>{item.href ? <Link href={item.href} className="d-ranklink" prefetch={false}>{item.label}</Link> : item.label}{item.note ? <span className="d-sub">{item.note}</span> : null}</span><b>{say(item.value, unit)}</b></div><div className="d-rank__bar" style={{ width: `${Math.max(.6, item.value / top * 100)}%` }} /></li>)}</ol> : <p className="d-hint">{empty}</p>}
    {list.length > most ? <button type="button" className="d-link" style={{ marginTop: 12 }} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${count(list.length)}`}</button> : null}
  </Chart>;
}
/** Parts of one whole, up to five; the rest is folded into Other. */
export function Split({ title, note, items, unit = "count", side }: { title: string; note?: ReactNode; items: { label: string; value: number }[]; unit?: ChartUnit; side?: ReactNode }) {
  const sorted = items.filter((item) => item.value > 0).sort((a, b) => b.value - a.value), rest = sorted.slice(5).reduce((sum, item) => sum + item.value, 0);
  const parts = [...sorted.slice(0, 5), ...(rest ? [{ label: "Other", value: rest }] : [])], all = parts.reduce((sum, item) => sum + item.value, 0);
  const tone = (index: number) => index < 5 ? `var(--s${index + 1})` : "var(--s0)";
  return <Chart title={title} note={note} side={side} head={["Part", "Amount", "Share"]} rows={parts.map((item) => [item.label, say(item.value, unit), percent(item.value, all)])}>
    {all ? <><div className="d-split" role="img" aria-label={parts.map((item) => `${item.label} ${percent(item.value, all)}`).join(", ")}>{parts.map((item, index) => <span key={item.label} title={`${item.label}: ${say(item.value, unit)}, ${percent(item.value, all)}`} style={{ flex: `${item.value} 1 0`, background: tone(index), color: index === 2 || index === 5 ? "var(--ink)" : undefined }}>{item.value / all >= .13 ? percent(item.value, all) : ""}</span>)}</div>
      <ul className="d-key">{parts.map((item, index) => <li key={item.label}><i style={{ background: tone(index) }} />{item.label}</li>)}</ul></> : <p className="d-hint">Nothing recorded for this period.</p>}
  </Chart>;
}
