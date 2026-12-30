"use client";
import { useState } from "react";

/** One measure per day. Single series, so the heading names it and no legend is needed. */
export function DayBars({ title, data }: { title: string; data: { label: string; value: number }[] }) {
  const [at, setAt] = useState<number | null>(null);
  const total = data.reduce((a, d) => a + d.value, 0);
  const max = Math.max(1, ...data.map((d) => d.value));
  const [W, H] = [600, 150];
  const step = W / data.length;
  const bar = Math.min(24, Math.max(2, step - 2));
  const d = at === null ? null : data[at];
  if (!total) return <div className="stack-s"><div className="row between"><h3>{title}</h3><span className="num strong">0</span></div><p className="small soft">None in this period.</p></div>;
  return (
    <div className="stack-s">
      <div className="row between"><h3>{title}</h3><span className="num strong">{total}</span></div>
      <div className="chart" onPointerLeave={() => setAt(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${title}: ${total} in total, at most ${max} in a day. The table below has every value.`}>
          <line x1={0} x2={W} y1={H} y2={H} stroke="var(--line)" vectorEffect="non-scaling-stroke" />
          {data.map((p, i) => {
            const h = (p.value / max) * (H - 26);
            const x = i * step + (step - bar) / 2;
            const r = Math.min(4, h, bar / 2);
            return (
              <g key={p.label} onPointerEnter={() => setAt(i)}>
                <rect x={i * step} y={0} width={step} height={H} fill="transparent" />
                {h > 0 && <path d={`M${x} ${H}V${H - h + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${H}z`} fill={at === i ? "var(--brand)" : "var(--bar)"} />}
              </g>
            );
          })}
        </svg>
        {d && <div className="tip" style={{ left: `${((at! + 0.5) / data.length) * 100}%`, top: `${100 - (d.value / max) * 82}%` }}><strong>{d.value}</strong> {d.label}</div>}
      </div>
      <div className="row between small soft"><span>{data[0]?.label}</span><span>{data.at(-1)?.label}</span></div>
    </div>
  );
}
