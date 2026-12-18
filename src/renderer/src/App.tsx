import { Activity, CircleAlert, CircleCheck, ListChecks, Moon, Settings as SettingsIcon, Sun, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SampleDetail, SampleFilter, SampleSummary, Settings, Status } from '../../shared/types'
import { ActivityView } from './ActivityView'
import { BrandMark, StellarMark } from './art'
import { SampleView } from './SampleView'
import { SettingsView } from './SettingsView'
import { Worklist } from './Worklist'
import { errorText, initials } from './util'

type View = 'worklist' | 'activity' | 'settings'
type Theme = 'light' | 'dark'
interface Toast { id: number; text: string; tone: 'ok' | 'error' }

const NAV: Array<{ id: View; label: string; icon: typeof Activity }> = [
  { id: 'worklist', label: 'Worklist', icon: ListChecks },
  { id: 'activity', label: 'Connections', icon: Activity },
  { id: 'settings', label: 'Settings', icon: SettingsIcon }
]

function startTheme(): Theme {
  const saved = localStorage.getItem('axon-theme')
  if (saved === 'light' || saved === 'dark') return saved
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function App() {
  const [view, setView] = useState<View>('worklist')
  const [filter, setFilter] = useState<SampleFilter>({ view: 'all', search: '' })
  const [samples, setSamples] = useState<SampleSummary[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<SampleDetail | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [reviewer, setReviewer] = useState('')
  const [theme, setTheme] = useState<Theme>(startTheme)
  const [toast, setToast] = useState<Toast | null>(null)
  const [pulse, setPulse] = useState(0)
  const lastTotal = useRef<number | null>(null)

  const notify = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    setToast({ id: Date.now(), text, tone })
  }, [])
  const fail = useCallback((text: string) => notify(text, 'error'), [notify])

  useEffect(() => {
    if (!toast || toast.tone === 'error') return
    const t = setTimeout(() => setToast(null), 3200)
    return () => clearTimeout(t)
  }, [toast])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('axon-theme', theme)
  }, [theme])

  const refresh = useCallback(async () => {
    try {
      const [list, st] = await Promise.all([window.axon.listSamples(filter), window.axon.getStatus()])
      setSamples(list)
      setStatus(st)
      // A result just came in: send a pulse down the signal path.
      if (lastTotal.current !== null && st.counts.total > lastTotal.current) setPulse((p) => p + 1)
      lastTotal.current = st.counts.total
      if (selectedId !== null) setDetail(await window.axon.getSample(selectedId))
    } catch (e) {
      fail(errorText(e))
    }
  }, [filter, selectedId, fail])

  useEffect(() => {
    void refresh()
    return window.axon.onChanged(() => void refresh())
  }, [refresh])

  useEffect(() => {
    void window.axon.getSettings().then((s) => {
      setSettings(s)
      setReviewer(s.reviewer)
    })
  }, [])

  const select = useCallback((id: number) => {
    setSelectedId(id)
    void window.axon.getSample(id).then(setDetail)
  }, [])

  const showFilter = (v: NonNullable<SampleFilter['view']>): void => {
    setFilter({ view: v, search: '' })
    setView('worklist')
  }

  // Keyboard: Ctrl+1/2/3 switch pages, / searches, J K and the arrows move through the worklist.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target instanceof HTMLElement ? e.target : document.body
      if (e.ctrlKey && ['1', '2', '3'].includes(e.key)) {
        e.preventDefault()
        setView(NAV[Number(e.key) - 1].id)
        return
      }
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
      if (typing || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('.scrim')) return
      if (e.key === '/') {
        e.preventDefault()
        setView('worklist')
        requestAnimationFrame(() => document.getElementById('search')?.focus())
        return
      }
      if (view !== 'worklist' || samples.length === 0) return
      const arrows = el === document.body || !!el.closest('.worklist')
      const dir = e.key === 'j' || (arrows && e.key === 'ArrowDown') ? 1 : e.key === 'k' || (arrows && e.key === 'ArrowUp') ? -1 : 0
      if (dir === 0) return
      e.preventDefault()
      const i = samples.findIndex((s) => s.id === selectedId)
      select(samples[i < 0 ? 0 : Math.max(0, Math.min(samples.length - 1, i + dir))].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, samples, selectedId, select])

  const saveReviewer = async (): Promise<void> => {
    if (!settings || reviewer.trim() === settings.reviewer) return
    // Start from what is stored now, so a name change can never undo other settings.
    const current = await window.axon.getSettings()
    setSettings(await window.axon.saveSettings({ ...current, reviewer: reviewer.trim() }))
  }

  /** Run a review action and show its outcome (or its error). */
  const act = async (fn: () => Promise<SampleDetail>, done?: string): Promise<boolean> => {
    try {
      setDetail(await fn())
      if (done) notify(done)
      else setToast(null)
      return true
    } catch (e) {
      fail(errorText(e))
      return false
    }
  }

  const c = status?.counts
  const inbound = status?.inbound
  return (
    <div className="app">
      <nav className="rail" aria-label="Main">
        <div className="brand">
          <BrandMark />
          <span className="brand-text">
            <span className="brand-name">Axon</span>
            <span className="brand-sub">Haematology review</span>
          </span>
        </div>

        {NAV.map((n, i) => (
          <button
            key={n.id}
            className={view === n.id ? 'rail-item on' : 'rail-item'}
            aria-current={view === n.id ? 'page' : undefined}
            title={`Ctrl+${i + 1}`}
            onClick={() => setView(n.id)}
          >
            <n.icon size={18} /> {n.label}
            {n.id === 'worklist' && c && c.unreviewed > 0 && <span className="count" key={c.unreviewed}>{c.unreviewed}</span>}
            {n.id === 'activity' && status && (!inbound?.listening || status.targets.some((t) => !t.connected && t.lastError !== 'Disabled')) && (
              <span className="count count-bad" aria-label="Connection problem">!</span>
            )}
          </button>
        ))}

        <div className="rail-foot">
          <label className="reviewer" htmlFor="reviewer">
            <span className={reviewer.trim() ? 'avatar' : 'avatar avatar-unset'}>{initials(reviewer) || '?'}</span>
            <span className="reviewer-field">
              <span className="field-label">Reviewer</span>
              <input
                id="reviewer"
                placeholder="Your name"
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value)}
                onBlur={() => void saveReviewer()}
              />
            </span>
          </label>
          <div className="rail-meta">
            <span className="version">Version {__APP_VERSION__}</span>
            <button
              className="btn icon ghost"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
          <div className="maker" aria-label="By Stellar Infomatica">
            <StellarMark size={18} />
            <span className="maker-text">
              <span className="maker-by">by</span> Stellar <span className="maker-light">Infomatica</span>
            </span>
          </div>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <div className="path" role="group" aria-label="Signal path">
            <Node
              tone={!inbound ? 'idle' : !inbound.listening ? 'bad' : inbound.analysers.length > 0 ? 'ok' : 'idle'}
              label="Analyser"
              text={
                !inbound ? '…'
                  : !inbound.listening ? inbound.error || 'Not listening'
                    : inbound.analysers.length > 0 ? 'Connected' : `Waiting on port ${inbound.port}`
              }
              onClick={() => setView('activity')}
            />
            <Wire live={!!inbound?.listening} pulse={pulse} />
            <span className="path-core" title="Axon"><BrandMark size={22} /></span>
            <Wire live={!!status?.targets.some((t) => t.connected)} pulse={pulse} late />
            {status?.targets.length === 0 && <Node tone="idle" label="Forwarding" text="No target set up" onClick={() => setView('settings')} />}
            {status?.targets.map((t) => (
              <Node
                key={t.id}
                tone={t.lastError === 'Disabled' ? 'idle' : t.connected ? 'ok' : 'bad'}
                label={t.name}
                text={t.connected ? (t.pending > 0 ? `${t.pending} queued` : 'Connected') : `${t.lastError || 'Connecting'}${t.pending > 0 ? ` · ${t.pending} queued` : ''}`}
                onClick={() => setView('activity')}
              />
            ))}
          </div>
          <div className="spacer" />
          {c && (
            <div className="tallies">
              <button className="tally t-critical" onClick={() => showFilter('critical')}><b>{c.critical}</b> critical</button>
              <button className="tally t-abnormal" onClick={() => showFilter('unreviewed')}><b>{c.unreviewed}</b> to review</button>
              {c.held > 0 && <button className="tally t-held" onClick={() => showFilter('held')}><b>{c.held}</b> held</button>}
              <button className="tally" onClick={() => showFilter('all')}><b>{c.total}</b> total</button>
            </div>
          )}
        </header>

        <div className="view" key={view}>
          {view === 'worklist' && (
            <div className="split">
              <Worklist
                samples={samples}
                filter={filter}
                counts={c}
                selectedId={selectedId}
                onFilter={setFilter}
                onSelect={select}
                onTest={() => setView('activity')}
              />
              <SampleView sample={selectedId === null ? null : detail} reviewer={reviewer} act={act} notify={notify} />
            </div>
          )}
          {view === 'activity' && <ActivityView status={status} onError={fail} onOpenSettings={() => setView('settings')} />}
          {view === 'settings' && settings && (
            <SettingsView
              settings={settings}
              onSaved={(s) => {
                setSettings(s)
                setReviewer(s.reviewer)
                notify('Settings saved')
              }}
              onError={fail}
            />
          )}
        </div>
      </div>

      {toast && (
        <div className={`toast toast-${toast.tone}`} key={toast.id} role={toast.tone === 'error' ? 'alert' : 'status'}>
          {toast.tone === 'error' ? <CircleAlert size={17} /> : <CircleCheck size={17} />}
          <span>{toast.text}</span>
          <button className="btn icon ghost" aria-label="Dismiss" onClick={() => setToast(null)}><X size={15} /></button>
        </div>
      )}
    </div>
  )
}

function Node(props: { tone: 'ok' | 'bad' | 'idle'; label: string; text: string; onClick(): void }) {
  return (
    <button className={`node node-${props.tone}`} title={`${props.label}: ${props.text}`} onClick={props.onClick}>
      <span className="dot" />
      <span className="node-label">{props.label}</span>
      <span className="node-text">{props.text}</span>
    </button>
  )
}

/** The fibre between two nodes. A pulse runs along it each time a result arrives. */
function Wire(props: { live: boolean; pulse: number; late?: boolean }) {
  return (
    <span className={props.live ? 'wire live' : 'wire'} aria-hidden="true">
      {props.pulse > 0 && props.live && <span className={props.late ? 'wire-pulse late' : 'wire-pulse'} key={props.pulse} />}
    </span>
  )
}
