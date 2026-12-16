/** Drawn assets. Colours come from the theme, so they follow light and dark. */

/** An axon: a cell body, its fibre, and the terminals it signals to. */
export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="var(--accent)" />
      <g fill="none" stroke="var(--accent-ink)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12.5 16h6.5" />
        <path d="M19 16l4.5-5.5M19 16h5.5M19 16l4.5 5.5" />
      </g>
      <circle cx="9.5" cy="16" r="3.6" fill="var(--accent-ink)" />
      <g fill="var(--accent-ink)">
        <circle cx="24" cy="9.8" r="1.5" /><circle cx="25.4" cy="16" r="1.5" /><circle cx="24" cy="22.2" r="1.5" />
      </g>
    </svg>
  )
}

/**
 * The Stellar Infomatica company mark: four discs, and the star formed in the space between them.
 * Discs follow the text colour; the star is always the company violet.
 */
export function StellarMark({ size = 16 }: { size?: number }) {
  return (
    <svg className="stellar-mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" fill="currentColor">
      <circle cx="22" cy="22" r="20" /><circle cx="78" cy="22" r="20" /><circle cx="22" cy="78" r="20" /><circle cx="78" cy="78" r="20" />
      <path d="M50 22A28 28 0 0 0 78 50A28 28 0 0 0 50 78A28 28 0 0 0 22 50A28 28 0 0 0 50 22Z" fill="#8f6bff" />
    </svg>
  )
}

/** A blood film: red cells, a neutrophil, a lymphocyte and platelets, drifting slowly. */
export function BloodFilm() {
  const red = (cx: number, cy: number, r = 13, k = '') => (
    <g className={`drift ${k}`} key={`${cx}-${cy}`}>
      <circle cx={cx} cy={cy} r={r} fill="var(--red-bg)" stroke="var(--red)" strokeOpacity="0.45" strokeWidth="1.2" />
      <circle cx={cx} cy={cy} r={r * 0.42} fill="var(--red)" fillOpacity="0.14" />
    </g>
  )
  return (
    <svg className="art" width="260" height="170" viewBox="0 0 260 170" aria-hidden="true">
      {red(46, 48)}{red(82, 34, 12, 'd2')}{red(64, 92, 14, 'd3')}{red(118, 118, 13)}{red(196, 44, 13, 'd2')}
      {red(224, 96, 12, 'd3')}{red(168, 132, 14, 'd2')}{red(28, 122, 11, 'd3')}{red(150, 30, 11)}
      <g className="drift d2">
        <circle cx="132" cy="74" r="21" fill="var(--accent-bg)" stroke="var(--accent)" strokeOpacity="0.5" strokeWidth="1.2" />
        <g fill="var(--accent)" fillOpacity="0.8">
          <ellipse cx="123" cy="68" rx="7" ry="8.5" /><ellipse cx="134" cy="80" rx="8" ry="6.5" /><ellipse cx="141" cy="67" rx="6" ry="7.5" />
        </g>
        <path d="M127 74q4 5 9 3M137 74q3-3 3-5" fill="none" stroke="var(--accent)" strokeOpacity="0.8" strokeWidth="2.4" strokeLinecap="round" />
      </g>
      <g className="drift d3">
        <circle cx="196" cy="100" r="14" fill="var(--blue-bg)" stroke="var(--blue)" strokeOpacity="0.5" strokeWidth="1.2" />
        <circle cx="197.5" cy="100.5" r="9.5" fill="var(--blue)" fillOpacity="0.75" />
      </g>
      <g className="drift" fill="var(--amber)" fillOpacity="0.75">
        <circle cx="98" cy="64" r="2.6" /><circle cx="104" cy="70" r="2.1" /><circle cx="160" cy="96" r="2.4" />
        <circle cx="88" cy="134" r="2.4" /><circle cx="228" cy="62" r="2.2" /><circle cx="52" cy="148" r="2" />
      </g>
    </svg>
  )
}

/** Deterministic pseudo-random points, so the drawing is the same on every render. */
function cluster(seed: number, n: number, cx: number, cy: number, sx: number, sy: number): Array<[number, number]> {
  let s = seed
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
  return Array.from({ length: n }, () => {
    const a = rnd() * Math.PI * 2
    const d = Math.sqrt(-2 * Math.log(1 - rnd() * 0.98)) / 2
    return [cx + Math.cos(a) * d * sx, cy + Math.sin(a) * d * sy]
  })
}

const CLUSTERS = [
  { color: 'var(--blue)', pts: cluster(7, 46, 62, 104, 16, 12) },
  { color: 'var(--green)', pts: cluster(19, 30, 96, 84, 13, 10) },
  { color: 'var(--accent)', pts: cluster(31, 70, 138, 62, 26, 20) },
  { color: 'var(--amber)', pts: cluster(43, 18, 176, 34, 12, 8) }
]

/** An empty differential scattergram, for results that came without graphs. */
export function ScatterArt() {
  return (
    <svg className="art" width="230" height="150" viewBox="0 0 230 150" aria-hidden="true">
      <path d="M28 14v114h188" fill="none" stroke="var(--line)" strokeWidth="1.5" strokeLinecap="round" />
      {CLUSTERS.map((c, i) => (
        <g key={i} fill={c.color} fillOpacity="0.55">
          {c.pts.map(([x, y], j) => <circle key={j} cx={x.toFixed(1)} cy={y.toFixed(1)} r="1.6" />)}
        </g>
      ))}
    </svg>
  )
}
