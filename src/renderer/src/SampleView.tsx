import {
  ArrowDownRight, ArrowUpRight, Check, ChevronDown, CircleAlert, CircleCheck, CircleDashed, FileDown, Info, Inbox, Pencil, Send, TriangleAlert, UserCheck
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Alert, Observation, SampleDetail } from '../../shared/types'
import { BloodFilm, ScatterArt } from './art'
import { PanelReading, ReadingStrip, ReadingTab, sectionFor } from './ReadingView'
import {
  DELIVERY_LABEL, LEVEL_LABEL, dateTimeOf, errorText, isFlagged, isHigh, isLow, isSuspect, notMeasured, prettyUnit, screenColumns, timeOf
} from './util'

const REASONS = ['Smear review', 'Manual count', 'Rerun result', 'Sample problem (clot, clumps, lipaemia)']

type Act = (fn: () => Promise<SampleDetail>, done?: string) => Promise<boolean>
type Tab = 'results' | 'reading' | 'graphs' | 'history'

type Notify = (text: string, tone?: 'ok' | 'error') => void

export function SampleView(props: { sample: SampleDetail | null; reviewer: string; act: Act; notify: Notify }) {
  const { sample, reviewer, act, notify } = props
  const [exporting, setExporting] = useState(false)
  const [editing, setEditing] = useState<Observation | null>(null)
  const [tab, setTab] = useState<Tab>('results')
  const [linked, setLinked] = useState<string[]>([])

  useEffect(() => {
    setEditing(null)
    setTab('results')
    setLinked([])
  }, [sample?.id])

  if (!sample) {
    return (
      <section className="detail detail-empty">
        <BloodFilm />
        <h2>Select a sample</h2>
        <p>Its results open here, one parameter at a time, with anything that needs a second look at the top.</p>
        <p className="keys"><kbd>J</kbd> <kbd>K</kbd> move through the list <kbd>/</kbd> search</p>
      </section>
    )
  }

  const exportReport = async (): Promise<void> => {
    setExporting(true)
    try {
      const path = await window.axon.exportReport(sample.id)
      if (path) notify(`Report saved as ${path.split(/[\\/]/).pop()}`)
    } catch (e) {
      notify(errorText(e), 'error')
    } finally {
      setExporting(false)
    }
  }

  const historyCount = sample.edits.length + sample.deliveries.length
  const TABS: Array<{ id: Tab; label: string; count?: number }> = [
    { id: 'results', label: 'Results' },
    { id: 'reading', label: 'Reading' },
    { id: 'graphs', label: 'Graphs', count: sample.graphs.length },
    { id: 'history', label: 'History', count: historyCount }
  ]

  return (
    <section className="detail" key={sample.id}>
      <header className="detail-head">
        <div className="detail-title">
          <div>
            <h1 className="detail-id">{sample.sampleId}</h1>
            <div className="detail-meta">
              {sample.patientName || 'No patient name sent'}
              {sample.patientId && sample.patientId !== sample.sampleId ? ` · Patient ID ${sample.patientId}` : ''}
              {sample.sex ? ` · ${sample.sex}` : ''}
              {' · '}
              {sample.analyser || sample.instrument || 'Analyser'} · {dateTimeOf(sample.measuredAt || sample.receivedAt)}
            </div>
          </div>
          <div className="detail-actions">
            <button className="btn" disabled={exporting} onClick={() => void exportReport()} title="Save the results, graphs and reading as a PDF">
              <FileDown size={15} /> {exporting ? 'Preparing…' : 'Download PDF'}
            </button>
            {sample.delivery === 'held' && (
              <button className="btn btn-primary" onClick={() => void act(() => window.axon.release(sample.id, reviewer), 'Released to the LIS')}>
                <Send size={15} /> Release to LIS
              </button>
            )}
            {sample.delivery !== 'held' && sample.resendNeeded && (
              <button className="btn btn-primary" onClick={() => void act(() => window.axon.resend(sample.id, reviewer), 'Corrected result sent')}>
                <Send size={15} /> Send corrected result
              </button>
            )}
            {!sample.reviewedAt && sample.delivery !== 'held' && (
              <button className="btn" onClick={() => void act(() => window.axon.markReviewed(sample.id, reviewer), 'Marked as reviewed')}>
                <Check size={15} /> Mark reviewed
              </button>
            )}
          </div>
        </div>

        <Journey sample={sample} />

        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'tab on' : 'tab'} onClick={() => setTab(t.id)}>
              {t.label}
              {!!t.count && <span className="tab-count">{t.count}</span>}
            </button>
          ))}
        </div>
      </header>

      <div className="detail-body" key={tab}>
        {tab === 'results' && (
          <>
            {sample.resendNeeded && sample.delivery !== 'held' && (
              <div className="note">
                <Info size={17} />
                <p>
                  This sample was edited after it was sent. The LIS still has the earlier values until you send the
                  corrected result, and some systems will not overwrite a value they already hold.
                </p>
              </div>
            )}

            {sample.alerts.length > 0 && (
              <div className="alerts">
                {sample.alerts.map((a) => (
                  <AlertCard key={a.id} alert={a} onLink={setLinked} />
                ))}
              </div>
            )}

            {sample.reading && <ReadingStrip r={sample.reading} onOpen={() => setTab('reading')} />}

            <div className="panels">
              {screenColumns(sample.observations).map((col) => {
                const out = col.rows.filter((o) => isFlagged(o.flag)).length
                const read = sectionFor(col.title, sample.reading)
                return (
                  <div className="panel" key={col.title}>
                    <div className="panel-head">
                      <h2>{col.title}</h2>
                      <span className={out > 0 ? 'panel-count out' : 'panel-count'}>{out > 0 ? `${out} flagged` : 'All in range'}</span>
                    </div>
                    {read && <PanelReading s={read} onLink={setLinked} />}
                    {col.rows.map((o) => (
                      <ParamRow key={o.id} o={o} linked={linked.includes(o.code)} onEdit={() => setEditing(o)} />
                    ))}
                  </div>
                )
              })}
            </div>
          </>
        )}

        {tab === 'reading' && <ReadingTab r={sample.reading} />}

        {tab === 'graphs' && (
          sample.graphs.length === 0 ? (
            <div className="blank">
              <ScatterArt />
              <h2>No graphs with this result</h2>
              <p>The analyser sent the numbers only. Histograms and scattergrams appear here when it sends them.</p>
            </div>
          ) : (
            <div className="graphs">
              {sample.graphs.map((g) => (
                <figure key={g.id}>
                  <img src={g.dataUrl} alt={g.name} />
                  <figcaption>{g.name}</figcaption>
                </figure>
              ))}
            </div>
          )
        )}

        {tab === 'history' && <History sample={sample} />}
      </div>

      {editing && (
        <EditDialog
          o={editing}
          reviewer={reviewer}
          onClose={() => setEditing(null)}
          onSave={async (value, reason) => {
            const ok = await act(() => window.axon.editResult(sample.id, editing.code, value, reviewer, reason), `${editing.code} changed to ${value}`)
            if (ok) setEditing(null)
          }}
        />
      )}
    </section>
  )
}

/** Where the sample stands: received, checked against the rules, sent on, reviewed. */
function Journey({ sample }: { sample: SampleDetail }) {
  const sendTone = sample.delivery === 'forwarded' ? 'done' : sample.delivery === 'failed' ? 'bad' : sample.delivery === 'held' ? 'wait' : 'todo'
  const SendIcon = sample.delivery === 'forwarded' ? CircleCheck : sample.delivery === 'failed' ? CircleAlert : CircleDashed
  const LevelIcon = sample.level === 'critical' ? CircleAlert : sample.level === 'abnormal' ? TriangleAlert : CircleCheck
  return (
    <ol className="journey">
      <li className="step done">
        <Inbox size={16} />
        <span><b>Received</b><i>{timeOf(sample.receivedAt)}</i></span>
      </li>
      <li className={`step level-${sample.level}`}>
        <LevelIcon size={16} />
        <span>
          <b>{LEVEL_LABEL[sample.level]}</b>
          <i>{sample.alertCount === 0 ? 'Nothing to check' : `${sample.alertCount} finding${sample.alertCount === 1 ? '' : 's'}`}</i>
        </span>
      </li>
      <li className={`step ${sendTone}`}>
        <SendIcon size={16} />
        <span>
          <b>{DELIVERY_LABEL[sample.delivery]}</b>
          <i>
            {sample.delivery === 'held' ? 'Waiting for release'
              : sample.resendNeeded ? 'Edited since'
                : sample.delivery === 'forwarded' ? (sample.edited ? 'With edits' : 'As received')
                  : sample.delivery === 'none' ? 'No target was set' : 'To the LIS'}
          </i>
        </span>
      </li>
      <li className={sample.reviewedAt ? 'step done' : 'step todo'}>
        {sample.reviewedAt ? <UserCheck size={16} /> : <CircleDashed size={16} />}
        <span>
          <b>{sample.reviewedAt ? 'Reviewed' : 'Not reviewed'}</b>
          <i>{sample.reviewedAt ? `${sample.reviewedBy}, ${timeOf(sample.reviewedAt)}` : 'Open to anyone'}</i>
        </span>
      </li>
    </ol>
  )
}

function AlertCard({ alert, onLink }: { alert: Alert; onLink(codes: string[]): void }) {
  const Icon = alert.severity === 'info' ? Info : alert.severity === 'critical' ? CircleAlert : TriangleAlert
  // Critical findings open with what to do; the rest open on request, so the results stay in view.
  const [open, setOpen] = useState(alert.severity === 'critical')
  return (
    <div
      className={`alert alert-${alert.severity}${open ? ' open' : ''}`}
      onMouseEnter={() => onLink(alert.codes)}
      onMouseLeave={() => onLink([])}
      onFocus={() => onLink(alert.codes)}
      onBlur={() => onLink([])}
    >
      <button className="alert-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={18} />
        <span className="alert-title">{alert.title}</span>
        <span className="alert-message">{alert.message}</span>
        <ChevronDown size={16} className="chev" />
      </button>
      {open && <p className="alert-action">{alert.action}</p>}
    </div>
  )
}

function ParamRow({ o, linked, onEdit }: { o: Observation; linked: boolean; onEdit(): void }) {
  const high = isHigh(o.flag)
  const low = isLow(o.flag)
  const delta = o.numeric !== null && o.previous?.numeric != null ? o.numeric - o.previous.numeric : 0
  return (
    <div className={linked ? 'prow linked' : 'prow'}>
      <div className="p-what">
        <span className="p-code">
          {o.code}
          {o.researchOnly && <span className="ruo" title="Research use only on the analyser: shown for review, not a reportable result.">RUO</span>}
        </span>
        <span className="p-name" title={o.name}>{o.name.replace(' (absolute)', ', count')}</span>
      </div>
      <div className="p-flags">
        {isSuspect(o.flag) && <span className="flag f-suspect" title="The analyser marked this result unreliable. Confirm on a smear.">R</span>}
        {high && <span className="flag f-high" title="Above the reference range">H</span>}
        {low && <span className="flag f-low" title="Below the reference range">L</span>}
      </div>
      <button className={`value${high ? ' v-high' : low ? ' v-low' : ''}`} onClick={onEdit} title="Change this value">
        {o.edited && <s>{o.originalValue}</s>}
        {notMeasured(o.value) ? <span className="p-none">not measured</span> : <span className="v-num" key={o.value}>{o.value}</span>}
        <span className="v-unit">{prettyUnit(o.unit)}</span>
        <Pencil size={12} className="pencil" />
      </button>
      <div className="p-range">
        <RangeBar o={o} />
        {o.previous && (
          <span className="p-prev" title={`Previous result: ${o.previous.sampleId}, ${dateTimeOf(o.previous.at)}`}>
            {delta > 0 ? <ArrowUpRight size={12} /> : delta < 0 ? <ArrowDownRight size={12} /> : null}
            was {o.previous.value}
          </span>
        )}
      </div>
    </div>
  )
}

/** Where the value sits relative to its reference range (the middle band). */
function RangeBar({ o }: { o: Observation }) {
  if (o.refLow === null || o.refHigh === null || o.refHigh <= o.refLow) return <span className="range-text">{o.refRange}</span>
  let pos: number | null = null
  if (o.numeric !== null) {
    const t = (o.numeric - o.refLow) / (o.refHigh - o.refLow)
    pos = Math.max(3, Math.min(97, 25 + t * 50))
  }
  const outside = o.numeric !== null && (o.numeric < o.refLow || o.numeric > o.refHigh)
  return (
    <span className="range" title={`Reference range ${o.refLow} to ${o.refHigh}`}>
      <span className="range-track">
        <span className="range-normal" />
        {pos !== null && <span className={outside ? 'range-mark out' : 'range-mark'} style={{ left: `${pos}%` }} />}
      </span>
      <span className="range-text">{o.refLow} – {o.refHigh}</span>
    </span>
  )
}

function History({ sample }: { sample: SampleDetail }) {
  const [showRaw, setShowRaw] = useState(false)
  type Item = { at: string; tone: string; title: string; text: string }
  const items: Item[] = [
    { at: sample.receivedAt, tone: 'done', title: 'Received from the analyser', text: sample.analyser || sample.instrument || 'Analyser' },
    ...sample.edits.map((e) => ({
      at: e.at, tone: 'edit', title: `${e.code} changed from ${e.oldValue} to ${e.newValue}`, text: `${e.user} · ${e.reason}`
    })),
    ...sample.deliveries.map((d) => ({
      at: d.sentAt || d.createdAt,
      tone: d.status === 'sent' ? 'done' : d.status === 'failed' ? 'bad' : 'wait',
      title: `${d.status === 'sent' ? 'Sent to' : d.status === 'failed' ? 'Could not send to' : 'Queued for'} ${d.targetName}`,
      text: [d.kind === 'original' ? 'As received from the analyser' : 'With edits', d.status === 'failed' ? 'will retry' : '', d.lastError || d.response].filter(Boolean).join(' · ')
    })),
    ...(sample.reviewedAt ? [{ at: sample.reviewedAt, tone: 'done', title: 'Reviewed', text: sample.reviewedBy }] : [])
  ].sort((a, b) => a.at.localeCompare(b.at))

  return (
    <div className="history">
      <ol className="timeline">
        {items.map((it, i) => (
          <li key={i} className={`tl tl-${it.tone}`}>
            <span className="tl-dot" />
            <div>
              <div className="tl-title">{it.title}</div>
              <div className="tl-text">{it.text}</div>
            </div>
            <time>{dateTimeOf(it.at)}</time>
          </li>
        ))}
        {sample.deliveries.length === 0 && (
          <li className="tl tl-wait">
            <span className="tl-dot" />
            <div>
              <div className="tl-title">{sample.delivery === 'held' ? 'Held in Axon' : 'Not sent'}</div>
              <div className="tl-text">
                {sample.delivery === 'held'
                  ? 'Nothing has been sent for this sample yet.'
                  : 'No forwarding target was enabled when this result arrived.'}
              </div>
            </div>
          </li>
        )}
      </ol>
      <button className="link" onClick={() => setShowRaw(!showRaw)}>
        {showRaw ? 'Hide' : 'Show'} the analyser's original message
      </button>
      {showRaw && <pre className="raw">{sample.rawText}</pre>}
    </div>
  )
}

function EditDialog(props: {
  o: Observation
  reviewer: string
  onClose(): void
  onSave(value: string, reason: string): Promise<void>
}) {
  const { o } = props
  const [value, setValue] = useState(notMeasured(o.value) ? '' : o.value)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const n = Number(value)
  const numeric = value.trim() !== '' && !Number.isNaN(n)
  const valid = numeric && reason.trim() !== '' && props.reviewer.trim() !== ''
  const where = !numeric || o.refLow === null || o.refHigh === null ? '' : n < o.refLow ? 'below' : n > o.refHigh ? 'above' : 'within'

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-title"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid || busy) return
          setBusy(true)
          void props.onSave(value.trim(), reason.trim()).finally(() => setBusy(false))
        }}
      >
        <h2 id="edit-title">Change {o.name}</h2>
        <p className="muted">
          The analyser reported <b className="num">{o.originalValue}</b> {prettyUnit(o.unit)}. That value is kept, and this change is recorded with your name.
        </p>
        <label className="field-label" htmlFor="edit-value">New value{o.unit ? ` (${prettyUnit(o.unit)})` : ''}</label>
        <input id="edit-value" className="input num" autoFocus inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        {where && (
          <p className={where === 'within' ? 'hint' : 'hint warn'}>
            {where === 'within' ? 'Within' : where === 'below' ? 'Below' : 'Above'} the reference range {o.refLow} – {o.refHigh}.
          </p>
        )}
        <label className="field-label" htmlFor="edit-reason">Reason</label>
        <input id="edit-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this being changed?" />
        <div className="chips">
          {REASONS.map((r) => (
            <button type="button" key={r} className={reason === r ? 'chip on' : 'chip'} onClick={() => setReason(r)}>{r}</button>
          ))}
        </div>
        {props.reviewer.trim() === '' && <p className="hint warn">Enter your name in the Reviewer box (bottom left) first.</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={props.onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!valid || busy}>Save change</button>
        </div>
      </form>
    </div>
  )
}
