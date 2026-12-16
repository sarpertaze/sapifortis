import { memo, useId, type CSSProperties } from "react";

// Each family converges at the shoulder, then opens out into individual barbs.
function flightPath(index: number) {
  const t = index / 16;
  return `M -60 ${55 + t * 345} C ${120 + t * 185} ${410 - t * 310} ${280 - t * 210} ${110 + t * 520} 378 445`;
}

function lowerPath(i: number) {
  return `M -30 ${795 - i * 12} Q 105 ${485 + i * 34} 395 430`;
}

const trails = [flightPath(1), lowerPath(2), flightPath(14), lowerPath(7)];

export const FlightWallpaper = memo(function FlightWallpaper() {
  const uid=useId().replace(/[^a-z0-9]/gi,"");
  return <div className="matrix-wallpaper" aria-hidden="true">
    {[0, 1].map(side =>
      <svg key={side} className="flight-wing" viewBox="0 0 500 800" preserveAspectRatio="none">
        <defs>
          <linearGradient id={`plume-${uid}-${side}`} x1="0" y1="0" x2="1" y2="0">
            <stop stopColor="var(--flight-hue)" />
            <stop offset=".47" stopColor="var(--accent)" />
            <stop offset=".88" stopColor="var(--flight-hue)" stopOpacity=".1" />
          </linearGradient>
          <linearGradient id={`tail-${uid}-${side}`}>
            <stop stopColor="var(--accent)" stopOpacity="0" />
            <stop offset="1" stopColor="var(--accent)" />
          </linearGradient>
        </defs>
        <g fill="none" stroke={`url(#plume-${uid}-${side})`}>
          {Array.from({ length: 17 }, (_, i) => <path key={i} d={flightPath(i)}
            strokeOpacity={i % 5 ? .43 : .86} vectorEffect="non-scaling-stroke" />)}
          {Array.from({ length: 9 }, (_, i) => <path key={i} strokeOpacity=".45"
            d={lowerPath(i)} />)}
        </g>
        <g fill="var(--accent)">
          {Array.from({ length: 54 }, (_, i) => {
            const x = (i * 173 + side * 53) % 485;
            const y = (i * i * 31 + i * 93 + side * 97) % 800;
            return i % 11 ? <circle key={i} cx={x} cy={y} r={i % 3 ? 1 : 1.8} opacity=".66" /> :
              <path key={i} transform={`translate(${x} ${y})`} d="M0 -7 Q1 -1 5 0 Q1 1 0 7 Q-1 1 -5 0 Q-1 -1 0 -7" />;
          })}
        </g>
        {trails.map((path, j) => <g key={path} className="flight-spark" style={{
          offsetPath: `path("${path}")`, offsetDistance: `${16 + j * 13}%`,
          animationDuration: `${5 + j * .85 + side * .45}s`, animationDelay: `-${1 + j * 1.8 + side * 1.4}s`,
        } as CSSProperties}>
          <path fill={`url(#tail-${uid}-${side})`} d="M-45 0 L0 -2 V2 Z" />
          <circle r="7" fill="var(--accent)" opacity=".18" />
          <circle r="2.7" fill="var(--text)" />
        </g>)}
      </svg>)}
  </div>;
});
