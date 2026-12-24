import { useState } from 'react';

/** One series, with the value under the pointer shown in words. */
export function Sparkline({ values, min = 0, max, format, label }: { values: number[]; min?: number; max?: number; format: (n: number) => string; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 240;
  const height = 44;
  const slots = 60;
  const top = Math.max(max ?? 0, ...values, min + 1);
  const x = (i: number) => width - (values.length - 1 - i) * (width / (slots - 1));
  const y = (v: number) => height - 3 - ((v - min) / (top - min)) * (height - 8);
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(Math.max(min, v)).toFixed(1)}`);
  const at = hover ?? values.length - 1;
  const value = values[at];

  return (
    <div className="spark">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label}, last two minutes`}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const position = ((e.clientX - box.left) / box.width) * width;
          const i = Math.round(values.length - 1 - (width - position) / (width / (slots - 1)));
          setHover(i >= 0 && i < values.length ? i : null);
        }}
      >
        <line x1="0" x2={width} y1={height - 1} y2={height - 1} className="spark-base" />
        {values.length > 1 && (
          <>
            <polygon points={`${x(0)},${height - 1} ${points.join(' ')} ${width},${height - 1}`} className="spark-area" />
            <polyline points={points.join(' ')} className="spark-line" vectorEffect="non-scaling-stroke" />
          </>
        )}
        {hover !== null && <line x1={x(at)} x2={x(at)} y1="0" y2={height} className="spark-cursor" vectorEffect="non-scaling-stroke" />}
      </svg>
      {hover !== null && value !== undefined && (
        <span className="spark-tip" style={{ left: `${Math.min(80, Math.max(0, (x(at) / width) * 100 - 10))}%` }}>
          {format(value)} · {(values.length - 1 - at) * 2 || 'now'}
          {values.length - 1 - at ? ' s ago' : ''}
        </span>
      )}
    </div>
  );
}
