import { CircleAlert, CircleCheck, Search, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Level, SampleFilter, SampleSummary, Status } from '../../shared/types'
import { DELIVERY_LABEL, LEVEL_LABEL, isFlagged, timeOf } from './util'

const VIEWS: Array<{ id: NonNullable<SampleFilter['view']>; label: string; count?: keyof Status['counts'] }> = [
  { id: 'all', label: 'All' },
  { id: 'unreviewed', label: 'To review', count: 'unreviewed' },
  { id: 'critical', label: 'Critical', count: 'critical' },
  { id: 'held', label: 'Held', count: 'held' },
  { id: 'failed', label: 'Send failed', count: 'failed' }
]

const LEVEL_ICON: Record<Level, typeof CircleAlert> = { critical: CircleAlert, abnormal: TriangleAlert, normal: CircleCheck }

export function Worklist(props: {
  samples: SampleSummary[]
  filter: SampleFilter
  counts?: Status['counts']
  /** Every configured analyser; with more than one, rows name theirs and can be filtered by it. */
  analysers?: Status['analysers']
  selectedId: number | null
  onFilter(f: SampleFilter): void
  onSelect(id: number): void
  onTest(): void
}) {
  const { samples, filter, counts } = props
  const several = (props.analysers?.length ?? 0) > 1
  const seen = useRef<Set<number> | null>(null)
  const [fresh, setFresh] = useState<Set<number>>(new Set())

  // Rows that arrive while the list is open slide in, so a new result is noticed.
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(samples.map((s) => s.id))
      return
    }
    const known = seen.current
    const arrived = samples.filter((s) => !known.has(s.id)).map((s) => s.id)
    samples.forEach((s) => known.add(s.id))
    if (arrived.length === 0 || arrived.length > 5) return
    setFresh(new Set(arrived))
    const t = setTimeout(() => setFresh(new Set()), 1800)
    return () => clearTimeout(t)
  }, [samples])

  useEffect(() => {
    document.querySelector('.row.selected')?.scrollIntoView({ block: 'nearest' })
  }, [props.selectedId])

  return (
    <section className="worklist" aria-label="Worklist">
      <div className="worklist-head">
        <label className="search">
          <Search size={15} />
          <input
            id="search"
            placeholder="Search sample ID or patient"
            value={filter.search ?? ''}
            onChange={(e) => props.onFilter({ ...filter, search: e.target.value })}
            onKeyDown={(e) => e.key === 'Escape' && (e.target as HTMLInputElement).blur()}
          />
          <kbd>/</kbd>
        </label>
        <div className="chips" role="tablist" aria-label="Filter">
          {VIEWS.map((v) => {
            const count = v.count && counts ? counts[v.count] : 0
            if ((v.id === 'held' || v.id === 'failed') && count === 0 && filter.view !== v.id) return null
            return (
              <button
                key={v.id}
                role="tab"
                aria-selected={filter.view === v.id}
                className={filter.view === v.id ? 'chip on' : 'chip'}
                onClick={() => props.onFilter({ ...filter, view: v.id })}
              >
                {v.label}
                {count > 0 && <span className="chip-count">{count}</span>}
              </button>
            )
          })}
        </div>
        {several && (
          <div className="chips chips-analyser" role="tablist" aria-label="Analyser">
            <button
              role="tab" aria-selected={!filter.analyser}
              className={!filter.analyser ? 'chip on' : 'chip'}
              onClick={() => props.onFilter({ ...filter, analyser: undefined })}
            >
              Every analyser
            </button>
            {props.analysers!.map((a) => (
              <button
                key={a.id} role="tab" aria-selected={filter.analyser === a.id}
                className={filter.analyser === a.id ? 'chip on' : 'chip'}
                onClick={() => props.onFilter({ ...filter, analyser: a.id })}
              >
                {a.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="rows">
        {samples.length === 0 && (
          <div className="empty">
            {filter.search || filter.view !== 'all' || filter.analyser ? (
              <>
                <p>No samples match this filter.</p>
                <button className="btn" onClick={() => props.onFilter({ view: 'all', search: '' })}>Show all samples</button>
              </>
            ) : (
              <>
                <p>No results yet. They appear here as the analyser sends them.</p>
                <button className="btn" onClick={props.onTest}>Send a test result</button>
              </>
            )}
          </div>
        )}
        {samples.map((s) => {
          const Icon = LEVEL_ICON[s.level]
          return (
            <button
              key={s.id}
              className={`row level-${s.level}${props.selectedId === s.id ? ' selected' : ''}${fresh.has(s.id) ? ' fresh' : ''}`}
              aria-current={props.selectedId === s.id}
              onClick={() => props.onSelect(s.id)}
            >
              <span className="row-level" title={LEVEL_LABEL[s.level]}><Icon size={17} /></span>
              <span className="row-main">
                <span className="row-top">
                  <span className="row-id">{s.sampleId}</span>
                  <span className="row-time">{timeOf(s.measuredAt || s.receivedAt)}</span>
                </span>
                <span className="row-name">{s.patientName || 'No patient name sent'}</span>
                <span className="row-values">
                  {(['WBC', 'HGB', 'PLT'] as const).map((code) => {
                    const h = s.headline[code]
                    return (
                      <span key={code} className={h && isFlagged(h.flag) ? 'hv flagged' : 'hv'}>
                        <i>{code}</i> {h?.value ?? '–'}
                      </span>
                    )
                  })}
                </span>
                <span className="row-tags">
                  {several && <span className="tag tag-source">{s.analyser || 'Removed analyser'}</span>}
                  {s.delivery === 'held' && <span className="tag tag-held">{DELIVERY_LABEL.held}</span>}
                  {s.delivery === 'failed' && <span className="tag tag-critical">{DELIVERY_LABEL.failed}</span>}
                  {s.delivery === 'pending' && <span className="tag">{DELIVERY_LABEL.pending}</span>}
                  {s.resendNeeded && <span className="tag tag-held">Edited, not re-sent</span>}
                  {s.reviewedAt && <span className="tag tag-ok">Reviewed</span>}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
