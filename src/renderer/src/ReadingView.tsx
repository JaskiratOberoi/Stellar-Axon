import { ChevronDown, CircleCheck, FlaskConical, Microscope, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { Reading, ReadingMentzer, ReadingSection } from '../../shared/types'

/**
 * The count read as patterns (see main/core/interpret.ts), shown three ways:
 * a one-line summary above the results, a reading under each result panel,
 * and the full figure on its own tab.
 */

const RED_CELLS = [
  ['Microcytosis, no anaemia', 'Normal red cells', 'Macrocytosis, no anaemia'],
  ['Microcytic anaemia', 'Normocytic anaemia', 'Macrocytic anaemia'],
  ['Raised Hb, small cells', 'Raised Hb', 'Raised Hb, large cells']
]
const WHITE_CELLS = [
  ['Neutrophil leukocytosis', 'Mixed leukocytosis', 'Lymphocytosis'],
  ['Relative neutrophilia', 'Normal white cells', 'Relative lymphocytosis'],
  ['Leukopenia, lymphopenia', 'Leukopenia', 'Leukopenia, neutropenia']
]
const SECTION_NAME = { red: 'Red cells', white: 'White cells', platelet: 'Platelets' } as const

/** Which reading belongs under which result panel. */
export function sectionFor(panelTitle: string, r: Reading | null): ReadingSection | null {
  if (!r) return null
  if (panelTitle.startsWith('White')) return r.white
  if (panelTitle.startsWith('Red')) return r.red
  if (panelTitle.startsWith('Platelets')) return r.platelet
  return null
}

/** One line above the results: what the count says as a whole, and what would settle it. */
export function ReadingStrip({ r, onOpen }: { r: Reading; onOpen(): void }) {
  return (
    <div className={r.ok ? 'reading-strip ok' : 'reading-strip'}>
      <Microscope size={18} />
      <div className="reading-strip-text">
        <p><b>Reading</b> {r.summary}</p>
        {r.followUp.length > 0 && (
          <p className="reading-follow">
            <span>Tests that may help</span>
            {r.followUp.map((f) => <i key={f}>{f}</i>)}
          </p>
        )}
      </div>
      <button className="link" onClick={onOpen}>Full reading</button>
    </div>
  )
}

/** The reading for one cell line, under its panel's heading. */
export function PanelReading({ s, onLink }: { s: ReadingSection; onLink(codes: string[]): void }) {
  const [open, setOpen] = useState(false)
  return (
    <div
      className={`panel-read${s.ok ? ' ok' : ''}${open ? ' open' : ''}`}
      onMouseEnter={() => onLink(s.codes)}
      onMouseLeave={() => onLink([])}
    >
      <button className="panel-read-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {s.ok ? <CircleCheck size={15} /> : <TriangleAlert size={15} />}
        <span className="panel-read-title">{s.title}</span>
        {s.points.length > 0 && <span className="panel-read-more">{s.points.length} more</span>}
        <ChevronDown size={15} className="chev" />
      </button>
      {open && (
        <div className="panel-read-body">
          <p>{s.meaning}</p>
          <Points items={s.points} />
        </div>
      )}
    </div>
  )
}

function Points({ items }: { items: string[] }) {
  if (items.length === 0) return null
  return <ul className="read-points">{items.map((p) => <li key={p}>{p}</li>)}</ul>
}

/** The three-by-three square with this result's cell marked. */
function Square(props: { labels: string[][]; cols: string[]; rows: string[]; at: { col: number; row: number }; normal: [number, number] }) {
  return (
    <div className="square" role="img" aria-label={`Pattern: ${props.labels[props.at.row][props.at.col]}`}>
      <span />
      {props.cols.map((c) => <span className="square-head" key={c}>{c}</span>)}
      {props.labels.map((row, r) => (
        [
          <span className="square-side" key={`h${r}`}>{props.rows[r]}</span>,
          ...row.map((label, c) => {
            const on = props.at.row === r && props.at.col === c
            const normal = props.normal[0] === r && props.normal[1] === c
            return <span key={`${r}${c}`} className={`square-cell${on ? (normal ? ' on fine' : ' on') : ''}`}>{label}</span>
          })
        ]
      ))}
    </div>
  )
}

/** The Mentzer index on its two-zone scale, cut at 13. */
function MentzerScale({ m }: { m: ReadingMentzer }) {
  // Eight either side of the cut, so 13 sits in the middle; a value beyond the ends is drawn at the end.
  const at = Math.min(97, Math.max(3, ((m.value - (m.cut - 8)) / 16) * 100))
  return (
    <div className={m.applied ? 'mentzer' : 'mentzer off'}>
      <div className="mentzer-fig">
        <span className="mentzer-name">Mentzer index</span>
        <span className="mentzer-val">{m.text}</span>
        <span className="mentzer-how">MCV {m.mcv} ÷ RBC {m.rbc}</span>
      </div>
      <div className="mentzer-scale">
        <div className="mentzer-track">
          <span className={m.applied && m.side === 'below' ? 'zone on' : 'zone'} />
          <span className={m.applied && m.side === 'above' ? 'zone on' : 'zone'} />
          <span className="mentzer-mark" style={{ left: `${at}%` }} />
        </div>
        <div className="mentzer-legend">
          <span>Below {m.cut}: thalassaemia trait</span>
          <b>{m.cut}</b>
          <span>Above {m.cut}: iron deficiency</span>
        </div>
      </div>
      <p className="mentzer-read"><b>{m.headline}.</b> {m.reading}</p>
    </div>
  )
}

/** NLR on its five steps, this result's step marked. */
function NlrLadder({ nlr }: { nlr: NonNullable<Reading['nlr']> }) {
  const b = nlr.bands[nlr.band]
  const span = (b.to ?? b.from * 2) - b.from
  const within = Math.min(0.94, Math.max(0.06, (nlr.value - b.from) / span))
  const at = ((nlr.band + within) / nlr.bands.length) * 100
  return (
    <div className="ladder" role="img" aria-label={`NLR ${nlr.text}, ${b.label}`}>
      <div className="ladder-value" style={{ left: `${at}%` }}>NLR {nlr.text}</div>
      <div className="ladder-track">
        {nlr.bands.map((s, i) => (
          <span key={s.label} className={`rung${i === nlr.band ? ' on' : ''}${i === 1 ? ' usual' : ''}${i >= 3 ? ' hot' : ''}`} />
        ))}
        <span className="ladder-mark" style={{ left: `${at}%` }} />
      </div>
      <div className="ladder-labels">
        {nlr.bands.map((s, i) => (
          <span key={s.label} className={i === nlr.band ? 'on' : ''}>{s.label}<i>{i === 0 ? `under ${s.to}` : s.to == null ? `${s.from} and over` : `${s.from} – ${s.to}`}</i></span>
        ))}
      </div>
    </div>
  )
}

function SectionCard({ s, children, extra }: { s: ReadingSection; children?: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <section className={`read-card read-${s.key}`}>
      <h2><span className="read-tag" />{SECTION_NAME[s.key]}</h2>
      {children}
      <p className={s.ok ? 'read-title ok' : 'read-title'}>{s.title}</p>
      <p className="read-meaning">{s.meaning}</p>
      <Points items={s.points} />
      {extra}
    </section>
  )
}

/** The full figure, on its own tab. */
export function ReadingTab({ r }: { r: Reading | null }) {
  if (!r) {
    return (
      <div className="blank">
        <FlaskConical size={40} strokeWidth={1.2} />
        <h2>This count cannot be read as a pattern</h2>
        <p>A reading needs a usable haemoglobin, MCV, white cell count and platelet count. One of them is missing or was rejected by the plausibility checks.</p>
      </div>
    )
  }
  return (
    <div className="reading">
      <div className={r.ok ? 'read-summary ok' : 'read-summary'}>
        <Microscope size={20} />
        <div>
          <h2>{r.ok ? 'Nothing stands out in this count' : 'What this count says'}</h2>
          <p>{r.summary}</p>
        </div>
      </div>

      <div className="read-grid">
        <SectionCard s={r.red} extra={r.mentzer && <MentzerScale m={r.mentzer} />}>
          {r.red.grid && (
            <Square labels={RED_CELLS} cols={['MCV low', 'MCV normal', 'MCV high']} rows={['Hb normal', 'Hb low', 'Hb high']} at={r.red.grid} normal={[0, 1]} />
          )}
        </SectionCard>

        <SectionCard s={r.white} extra={r.nlr && <NlrLadder nlr={r.nlr} />}>
          {r.white.grid && (
            <Square labels={WHITE_CELLS} cols={['Neutrophils lead', 'Balanced', 'Lymphocytes lead']} rows={['Count high', 'Count normal', 'Count low']} at={r.white.grid} normal={[1, 1]} />
          )}
        </SectionCard>

        <SectionCard s={r.platelet} />

        {r.indices.length > 0 && (
          <section className="read-card">
            <h2><span className="read-tag" />Calculated indices</h2>
            <table className="read-idx">
              <tbody>
                {r.indices.map((x) => (
                  <tr key={x.key}>
                    <th scope="row">{x.label}<span>{x.formula}</span></th>
                    <td className={x.flag ? 'num flag' : 'num'}>{x.text}</td>
                    <td>{x.reading}{x.source === 'calculated' && x.key !== 'mentzer' ? ' Worked out by Axon from the counts.' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="read-foot">The usual NLR step is the range the analyser sends with it; the steps above are published adult values, and the analyser does not send the patient's age, so none of them are adjusted for children.</p>
          </section>
        )}
      </div>

      <section className="read-card read-together">
        <h2><span className="read-tag" />The three cell lines together</h2>
        {r.together.length === 0
          ? <p className="read-meaning">Read together, the three cell lines make no combined pattern beyond the readings above.</p>
          : r.together.map((t) => (
            <div key={t.title} className="together">
              <p className="read-title">{t.title}</p>
              <p className="read-meaning">{t.meaning}</p>
            </div>
          ))}
        {r.followUp.length > 0 && (
          <p className="reading-follow">
            <span>Tests that may help, at the treating doctor's discretion</span>
            {r.followUp.map((f) => <i key={f}>{f}</i>)}
          </p>
        )}
      </section>

      <ul className="read-notes">
        <li>This is a pattern-based reading, not a diagnosis. It is shown here for review and is not sent to the LIS.</li>
        <li>Normal counts and indices do not exclude a serious infection, least of all early in an illness, and a single value matters less than its trend on repeat testing.</li>
        <li>Cell markers and platelet indices are analyser-derived, and an analyser can miss malaria parasites, atypical cells and band forms: where the picture does not fit, a peripheral smear settles it.</li>
      </ul>
    </div>
  )
}
