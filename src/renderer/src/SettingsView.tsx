import { Check, Copy, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { NetworkAddress, Settings, Target } from '../../shared/types'
import { errorText } from './util'

export function SettingsView(props: { settings: Settings; onSaved(s: Settings): void; onError(e: string): void }) {
  const [draft, setDraft] = useState<Settings>(props.settings)
  const [showKey, setShowKey] = useState(false)
  const [stored, setStored] = useState<Settings>(props.settings)
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored)
  const [addresses, setAddresses] = useState<NetworkAddress[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [copied, setCopied] = useState('')
  const [showVirtual, setShowVirtual] = useState(false)
  const real = addresses?.filter((a) => !a.virtual) ?? []
  const virtual = addresses?.filter((a) => a.virtual) ?? []
  // With no real adapter found, the virtual ones are all there is to show.
  const listed = showVirtual || real.length === 0 ? [...real, ...virtual] : real

  const loadAddresses = async (): Promise<void> => {
    setChecking(true)
    try {
      setAddresses(await window.axon.getAddresses())
    } catch (e) {
      props.onError(errorText(e))
    } finally {
      // Long enough to see that it looked again, even when nothing changed.
      setTimeout(() => setChecking(false), 500)
    }
  }
  useEffect(() => {
    void loadAddresses()
  }, [])

  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text)
    setCopied(text)
    setTimeout(() => setCopied(''), 1600)
  }

  // Always edit what is stored now, not a copy from when the app started.
  useEffect(() => {
    void window.axon.getSettings().then((s) => {
      setStored(s)
      setDraft(s)
    })
  }, [])

  const set = (patch: Partial<Settings>): void => {
    setDraft({ ...draft, ...patch })
  }
  const setTarget = (i: number, patch: Partial<Target>): void =>
    set({ targets: draft.targets.map((t, idx) => (idx === i ? { ...t, ...patch } : t)) })

  const save = async (): Promise<void> => {
    try {
      const s = await window.axon.saveSettings(draft)
      setDraft(s)
      setStored(s)
      props.onSaved(s)
    } catch (e) {
      props.onError(errorText(e))
    }
  }

  return (
    <section className="page">
      <div className="page-head"><h1>Settings</h1></div>

      <div className="card">
        <h2>Review before sending</h2>
        <p className="muted">
          By default every result is sent on to the LIS the moment it arrives, and critical or abnormal ones are
          highlighted here. Switch these on to keep such results in Axon until a reviewer releases them.
        </p>
        <label className="check">
          <input
            type="checkbox" role="switch" className="switch"
            checked={draft.hold.critical || draft.hold.abnormal}
            disabled={draft.hold.abnormal}
            onChange={(e) => set({ hold: { ...draft.hold, critical: e.target.checked } })}
          />
          <span>
            <b>Hold critical results</b>
            <i>For example neutrophils below 500/µL, platelets below 20,000/µL, haemoglobin below 7 g/dL.</i>
          </span>
        </label>
        <label className="check">
          <input
            type="checkbox" role="switch" className="switch"
            checked={draft.hold.abnormal}
            onChange={(e) => set({ hold: { ...draft.hold, abnormal: e.target.checked } })}
          />
          <span>
            <b>Hold abnormal results</b>
            <i>Anything flagged or outside its reference range. This includes critical results.</i>
          </span>
        </label>
      </div>

      <div className="card">
        <h2>Analyser connection</h2>
        <p className="muted">
          Axon listens here and the analyser connects to it. On the EDAN H60, set the LIS transfer mode to MLLP and
          enter the IP address and port shown below.
        </p>
        <div className="addresses">
          <div className="addresses-head">
            <span className="field-label">This PC's IP address</span>
            <button className="btn ghost small" onClick={() => void loadAddresses()} disabled={checking}>
              <RefreshCw size={14} className={checking ? 'spin' : ''} /> Refresh
            </button>
          </div>
          {addresses === null && <p className="muted">Looking…</p>}
          {addresses?.length === 0 && (
            <p className="warn">This PC is not connected to a network, so the analyser cannot reach it. Connect it and press Refresh.</p>
          )}
          {listed.map((a) => (
            <div className={a.virtual ? 'address virtual' : 'address'} key={a.adapter + a.address}>
              <span className="address-ip">{a.address}</span>
              <span className="address-port">port {draft.inbound.port}</span>
              <span className="address-adapter">{a.adapter}{a.virtual ? ' · virtual' : ''}</span>
              <button className="btn ghost small" onClick={() => copy(a.address)} aria-label={`Copy ${a.address}`}>
                {copied === a.address ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}
              </button>
            </div>
          ))}
          {real.length > 0 && virtual.length > 0 && (
            <button className="link small" onClick={() => setShowVirtual(!showVirtual)}>
              {showVirtual ? 'Hide' : 'Show'} {virtual.length} virtual adapter{virtual.length === 1 ? '' : 's'} (VPN, virtual machines)
            </button>
          )}
          {real.length > 1 && (
            <p className="hint">This PC has more than one network connection. Use the address on the network the analyser is plugged into.</p>
          )}
        </div>
        <div className="form-row">
          <div>
            <label className="field-label" htmlFor="in-port">Port</label>
            <input
              id="in-port" className="input short mono" inputMode="numeric" value={draft.inbound.port}
              onChange={(e) => set({ inbound: { ...draft.inbound, port: Number(e.target.value.replace(/\D/g, '')) || 0 } })}
            />
          </div>
          <label className="check inline">
            <input
              type="checkbox" role="switch" className="switch" checked={draft.inbound.sendAck}
              onChange={(e) => set({ inbound: { ...draft.inbound, sendAck: e.target.checked } })}
            />
            <span><b>Acknowledge each message</b><i>Leave off unless the analyser reports upload failures.</i></span>
          </label>
        </div>
      </div>

      <div className="card">
        <h2>Forward to</h2>
        <p className="muted">
          Axon connects to each of these as if it were the analyser and sends results in the analyser's own format.
          For Stellar Synapse on this PC, use host 127.0.0.1 and the port of its EDAN H60 instrument (7999 by default).
        </p>
        {draft.targets.length === 0 && <p className="warn">No target yet, so results are stored here but not sent anywhere.</p>}
        {draft.targets.map((t, i) => (
          <div className="form-row target" key={t.id}>
            <div className="grow">
              <label className="field-label" htmlFor={`t-name-${i}`}>Name</label>
              <input id={`t-name-${i}`} className="input" value={t.name} onChange={(e) => setTarget(i, { name: e.target.value })} />
            </div>
            <div className="grow">
              <label className="field-label" htmlFor={`t-host-${i}`}>Host or IP address</label>
              <input id={`t-host-${i}`} className="input mono" value={t.host} onChange={(e) => setTarget(i, { host: e.target.value })} />
            </div>
            <div>
              <label className="field-label" htmlFor={`t-port-${i}`}>Port</label>
              <input
                id={`t-port-${i}`} className="input short mono" inputMode="numeric" value={t.port}
                onChange={(e) => setTarget(i, { port: Number(e.target.value.replace(/\D/g, '')) || 0 })}
              />
            </div>
            <label className="check inline">
              <input type="checkbox" role="switch" className="switch" checked={t.enabled} onChange={(e) => setTarget(i, { enabled: e.target.checked })} />
              <span><b>Enabled</b></span>
            </label>
            <button
              className="btn icon" aria-label={`Remove ${t.name}`} title="Remove"
              onClick={() => set({ targets: draft.targets.filter((_, idx) => idx !== i) })}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        <button
          className="btn"
          onClick={() => set({
            targets: [...draft.targets, { id: `target-${Date.now()}`, name: 'Stellar Synapse', host: '127.0.0.1', port: 7999, enabled: true }]
          })}
        >
          <Plus size={15} /> Add target
        </button>
      </div>

      <div className="card">
        <h2>API for other software</h2>
        <p className="muted">
          Read-only access to processed results, flags, alerts, edits and graphs as JSON. Example:{' '}
          <span className="mono">GET http://127.0.0.1:{draft.api.port}/api/v1/samples</span> with the header{' '}
          <span className="mono">X-Axon-Key</span>.
        </p>
        <div className="form-row">
          <label className="check inline">
            <input type="checkbox" role="switch" className="switch" checked={draft.api.enabled} onChange={(e) => set({ api: { ...draft.api, enabled: e.target.checked } })} />
            <span><b>Switched on</b></span>
          </label>
          <div>
            <label className="field-label" htmlFor="api-port">Port</label>
            <input
              id="api-port" className="input short mono" inputMode="numeric" value={draft.api.port}
              onChange={(e) => set({ api: { ...draft.api, port: Number(e.target.value.replace(/\D/g, '')) || 0 } })}
            />
          </div>
          <label className="check inline">
            <input type="checkbox" role="switch" className="switch" checked={draft.api.network} onChange={(e) => set({ api: { ...draft.api, network: e.target.checked } })} />
            <span><b>Allow other computers</b><i>Off: only software on this PC can connect.</i></span>
          </label>
        </div>
        <label className="field-label" htmlFor="api-key">Access key</label>
        <div className="form-row">
          <input id="api-key" className="input mono grow" readOnly type={showKey ? 'text' : 'password'} value={draft.api.key} />
          <button className="btn" onClick={() => setShowKey(!showKey)}>{showKey ? 'Hide' : 'Show'}</button>
          <button className="btn" onClick={() => void navigator.clipboard.writeText(draft.api.key)}>Copy</button>
        </div>
      </div>

      {dirty && (
        <div className="savebar" role="region" aria-label="Unsaved changes">
          <span>You have changes that are not saved yet.</span>
          <button className="btn" onClick={() => setDraft(stored)}>Discard</button>
          <button className="btn btn-primary" onClick={() => void save()}>Save changes</button>
        </div>
      )}
    </section>
  )
}
