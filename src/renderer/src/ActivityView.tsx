import { Braces, Microscope, Server, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { LogEntry, Status } from '../../shared/types'
import { BrandMark } from './art'
import { dateTimeOf, errorText } from './util'

const TESTS = [
  { kind: 'normal', label: 'Normal count', text: 'Everything in range. Passes straight through.' },
  { kind: 'abnormal', label: 'Iron deficiency', text: 'Hb 9.4, MCV 69.5, RDW 21.5. Abnormal.' },
  { kind: 'suspect', label: 'Unreliable differential', text: 'Differential flagged R with "Atypical lymphocytes?".' },
  { kind: 'faulty', label: 'Impossible values', text: 'Negative NLR, PLR 8,090, P_LCC above the platelet count.' },
  { kind: 'dengue', label: 'Dengue pattern', text: 'Leukopenia, platelets 58,000, atypical lymphocytes up.' },
  { kind: 'critical', label: 'Febrile neutropenia', text: 'Neutrophils 300/µL, WBC 900. Critical.' }
] as const

type Tone = 'ok' | 'bad' | 'idle'

export function ActivityView(props: { status: Status | null; onError(e: string): void; onOpenSettings(): void }) {
  const [log, setLog] = useState<LogEntry[]>([])
  const { status } = props

  useEffect(() => {
    const load = (): void => void window.axon.getLog().then(setLog)
    load()
    return window.axon.onChanged(load)
  }, [])

  const analysers = status?.analysers ?? []
  const listening = analysers.filter((a) => a.enabled)
  const [testInto, setTestInto] = useState<string>('')
  const into = listening.find((a) => a.id === testInto) ?? listening[0]
  return (
    <section className="page">
      <div className="page-head">
        <h1>Connections</h1>
        <p className="page-sub">{status ? `${status.counts.total} results stored · ${status.counts.sent} sent on` : '…'}</p>
      </div>

      {status && analysers.length === 0 && (
        <p className="section-text warn">
          No analyser is set up, so Axon is not listening for results. <button className="link" onClick={props.onOpenSettings}>Add one in Settings</button>
        </p>
      )}
      <div className="lanes">
        {analysers.map((a) => {
          const inTone: Tone = !a.enabled ? 'idle' : !a.listening ? 'bad' : a.connectedFrom.length > 0 ? 'ok' : 'idle'
          return (
            <div className="flow lane" key={a.id}>
              <div className={`stop stop-${inTone}`}>
                <span className="stop-icon"><Microscope size={20} /></span>
                <h2>{a.name}</h2>
                <p>
                  {!a.enabled ? 'Switched off in Settings'
                    : !a.listening ? `Not listening: ${a.error}`
                      : a.connectedFrom.length > 0 ? `Connected from ${a.connectedFrom.join(', ')} on port ${a.port}`
                        : `Waiting on port ${a.port}`}
                </p>
              </div>

              <span className={a.listening ? 'link-line live' : 'link-line'} aria-hidden="true" />
              <div className="stop stop-core lane-core" title="Axon">
                <BrandMark size={30} />
                <p>Axon</p>
              </div>

              <div className="outs">
                {a.targets.length === 0 && (
                  <div className="out">
                    <span className="link-line" aria-hidden="true" />
                    <div className="stop stop-idle">
                      <span className="stop-icon"><Server size={20} /></span>
                      <h2>No destination</h2>
                      <p>This analyser's results are stored here but not sent on.</p>
                      <button className="link" onClick={props.onOpenSettings}>Add one in Settings</button>
                    </div>
                  </div>
                )}
                {a.targets.map((t) => {
                  const tone: Tone = t.lastError === 'Disabled' ? 'idle' : t.connected ? 'ok' : 'bad'
                  return (
                    <div className="out" key={t.id}>
                      <span className={t.connected ? 'link-line live' : tone === 'bad' ? 'link-line broken' : 'link-line'} aria-hidden="true" />
                      <div className={`stop stop-${tone}`}>
                        <span className="stop-icon"><Server size={20} /></span>
                        <h2>{t.name}</h2>
                        <p>
                          {t.connected ? 'Connected' : t.lastError || 'Connecting'}
                          {t.pending > 0 ? ` · ${t.pending} waiting to be sent` : ''}
                        </p>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      <div className="flow api-lane">
        <div className={`stop stop-${!status ? 'idle' : status.api.listening ? 'ok' : status.api.error ? 'bad' : 'idle'}`}>
          <span className="stop-icon"><Braces size={20} /></span>
          <h2>API</h2>
          <p>{!status ? '…' : status.api.listening ? `Listening on port ${status.api.port}` : status.api.error || 'Switched off'}</p>
        </div>
      </div>

      <h2 className="section-title">Send a test result</h2>
      <p className="section-text">
        Sends a made-up EDAN H60 result into {listening.length > 1 ? 'an analyser' : "the analyser"}'s port on Axon, so you can
        check the whole path without the instrument. Test results are forwarded like real ones; their sample IDs start
        with SIM.
      </p>
      {listening.length > 1 && (
        <div className="chips test-into" role="radiogroup" aria-label="Send into">
          {listening.map((a) => (
            <button
              key={a.id} role="radio" aria-checked={into?.id === a.id}
              className={into?.id === a.id ? 'chip on' : 'chip'} onClick={() => setTestInto(a.id)}
            >
              {a.name} <span className="chip-count">{a.port}</span>
            </button>
          ))}
        </div>
      )}
      <div className="tests">
        {TESTS.map((t) => (
          <button key={t.kind} className="test" onClick={() => void window.axon.simulate(t.kind, into?.id).catch((e) => props.onError(errorText(e)))}>
            <b>{t.label}</b>
            <span>{t.text}</span>
          </button>
        ))}
      </div>

      <h2 className="section-title">Fill the worklist</h2>
      <p className="section-text">
        Loads a pile of varied made-up samples at once, with histograms and a scattergram on each, so the review UI has
        something realistic to walk through. Sample IDs start with A0.
      </p>
      <Showcase onError={props.onError} />

      <h2 className="section-title">Activity</h2>
      {log.length === 0 && <p className="section-text">Nothing has happened yet.</p>}
      <div className="log">
        {log.map((l) => (
          <div key={l.id} className={`log-line log-${l.kind}`}>
            <span className="log-dot" />
            <span className="log-text">{l.text}</span>
            <time className="log-at">{dateTimeOf(l.at)}</time>
          </div>
        ))}
      </div>
    </section>
  )
}

function Showcase({ onError }: { onError(e: string): void }) {
  const [busy, setBusy] = useState(false)
  const [added, setAdded] = useState<number | null>(null)
  return (
    <div className="showcase">
      <button
        className="btn btn-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            const n = await window.axon.seedShowcase()
            setAdded(n)
          } catch (e) {
            onError(errorText(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Sparkles size={15} />
        {busy ? 'Loading…' : 'Load showcase data'}
      </button>
      {added !== null && (
        <span className="showcase-note">
          Added {added} sample{added === 1 ? '' : 's'}. They sit on the worklist with every CBC pattern Axon's rules
          know about, plus histograms and a scattergram on each.
        </span>
      )}
    </div>
  )
}
