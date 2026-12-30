import React from "react";
import type { TransientResult } from "../sim/spiceRunner";

interface WaveformChartProps {
  data: TransientResult;
}

export const WaveformChart: React.FC<WaveformChartProps> = ({ data }) => {
  const width = 262;
  const height = 136;
  const padL = 30;
  const padR = 8;
  const padT = 10;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (!data.ok || data.timesMs.length === 0 || data.series.length === 0) {
    return (
      <div className="empty-insp" style={{ padding: "8px 0" }}>
        {data.error || "No active node waveforms found."}
      </div>
    );
  }

  const maxT = Math.max(data.stopMs, data.timesMs[data.timesMs.length - 1] || 1);
  let minV = 0;
  let maxV = 1;
  for (const s of data.series) {
    for (const v of s.volts) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  const vSpan = Math.max(0.5, maxV - minV);
  const niceMax = Math.ceil((maxV + vSpan * 0.08) * 10) / 10;
  const niceMin = minV < 0 ? Math.floor((minV - vSpan * 0.08) * 10) / 10 : 0;
  const rangeV = Math.max(0.5, niceMax - niceMin);

  const sx = (t: number) => padL + (t / maxT) * plotW;
  const sy = (v: number) => padT + (1 - (v - niceMin) / rangeV) * plotH;

  const hTicks = [0, 0.25, 0.5, 0.75, 1];
  const vTicks = [0, 0.5, 1];

  return (
    <div>
      <svg
        width="100%"
        viewBox={`0 0 ${width} ${height}`}
        style={{ display: "block", background: "#f9fafb", border: "1px solid #e4e7ec", borderRadius: 6 }}
      >
        {hTicks.map((f) => {
          const y = padT + f * plotH;
          const val = niceMax - f * rangeV;
          return (
            <g key={`h${f}`}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="#e5e7eb" strokeWidth={0.8} />
              {(f === 0 || f === 0.5 || f === 1) && (
                <text
                  x={padL - 4}
                  y={y + 3}
                  fontSize={8}
                  fill="#667085"
                  textAnchor="end"
                  fontFamily="ui-monospace, monospace"
                >
                  {val.toFixed(1)}
                </text>
              )}
            </g>
          );
        })}

        {vTicks.map((f) => {
          const x = padL + f * plotW;
          const tVal = f * maxT;
          return (
            <g key={`v${f}`}>
              <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#e5e7eb" strokeWidth={0.8} />
              <text
                x={x}
                y={height - 5}
                fontSize={8}
                fill="#667085"
                textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"}
                fontFamily="ui-monospace, monospace"
              >
                {tVal.toFixed(0)}ms
              </text>
            </g>
          );
        })}

        {data.series.map((s) => {
          const pts = data.timesMs
            .map((t, i) => `${sx(t).toFixed(1)},${sy(s.volts[i] ?? 0).toFixed(1)}`)
            .join(" ");
          return (
            <polyline
              key={s.node}
              fill="none"
              stroke={s.color}
              strokeWidth={1.6}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={pts}
            />
          );
        })}
      </svg>

      <div className="wave-legend">
        {data.series.map((s) => {
          const lastV = s.volts[s.volts.length - 1] ?? 0;
          return (
            <span key={s.node} className="wave-pill mono">
              <span className="swatch" style={{ background: s.color, marginRight: 4, borderRadius: "50%" }} />
              {s.label}: {lastV.toFixed(2)}V
            </span>
          );
        })}
      </div>
    </div>
  );
};
