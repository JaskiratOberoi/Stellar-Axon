import { Check, Copy, Microscope, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Analyser, NetworkAddress, Settings, Target } from '../../shared/types'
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
  const setAnalyser = (ai: number, patch: Partial<Analyser>): void =>
    set({ analysers: draft.analysers.map((a, idx) => (idx === ai ? { ...a, ...patch } : a)) })
  const setTarget = (ai: number, ti: number, patch: Partial<Target>): void =>
    setAnalyser(ai, { targets: draft.analysers[ai].targets.map((t, idx) => (idx === ti ? { ...t, ...patch } : t)) })

  /**
   * A new analyser on the next free port pair after the last one: 11000 -> 11001 suggests
   * 11002 -> 11003, the way Synapse numbers its instruments. Every field can be changed.
   */
  const addAnalyser = (): void => {
    const used = new Set(draft.analysers.flatMap((a) => [a.port, ...a.targets.map((t) => t.port)]))
    used.add(draft.api.port)
    const last = draft.analysers[draft.analysers.length - 1]
    const lastTarget = last?.targets[0]
    let port = last ? last.port + 2 : 8999
    let targetPort = lastTarget ? lastTarget.port + 2 : 7999
    while (used.has(port) || used.has(targetPort)) {
      port += 2
      targetPort += 2
    }
    const n = draft.analysers.length + 1
    set({
      analysers: [...draft.analysers, {
        id: `analyser-${Date.now()}`,
        name: `EDAN H60 ${n}`,
        port,
        enabled: true,
        sendAck: false,
        targets: [{
          id: `target-${Date.now()}`,
          name: lastTarget?.name ?? 'Stellar Synapse',
          host: lastTarget?.host ?? '127.0.0.1',
          port: targetPort,
          enabled: true
        }]
      }]
    })
  }

  // The same checks Axon makes when saving, shown while editing.
  const clashes = (() => {
    const out: string[] = []
    const byPort = new Map<number, string[]>()
    for (const a of draft.analysers.filter((x) => x.enabled)) byPort.set(a.port, [...(byPort.get(a.port) ?? []), a.name || 'An analyser'])
    for (const [p, names] of byPort) {
      if (names.length > 1) out.push(`${names.join(' and ')} both use port ${p}.`)
      if (draft.api.enabled && p === draft.api.port) out.push(`${names[0]} uses port ${p}, which the API also uses.`)
    }
    return out
  })()
  const ip = real[0]?.address ?? listed[0]?.address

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
        <h2>Analysers</h2>
        <p className="muted">
          Each analyser connects to a port of its own on this PC, and Axon sends its results on to its own destination,
          as if Axon were that analyser. On each EDAN H60, set the LIS transfer mode to MLLP and enter this PC's IP
          address with that analyser's port.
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
        {draft.analysers.length === 0 && <p className="warn">No analyser set up, so Axon is not listening for results.</p>}
        {draft.analysers.map((a, ai) => (
          <section className={a.enabled ? 'analyser' : 'analyser off'} key={a.id} aria-label={a.name || `Analyser ${ai + 1}`}>
            <div className="form-row">
              <span className="analyser-icon" aria-hidden="true"><Microscope size={18} /></span>
              <div className="grow">
                <label className="field-label" htmlFor={`a-name-${ai}`}>Analyser</label>
                <input id={`a-name-${ai}`} className="input" value={a.name} onChange={(e) => setAnalyser(ai, { name: e.target.value })} />
              </div>
              <div>
                <label className="field-label" htmlFor={`a-port-${ai}`}>Port on this PC</label>
                <input
                  id={`a-port-${ai}`} className="input short mono" inputMode="numeric" value={a.port}
                  onChange={(e) => setAnalyser(ai, { port: Number(e.target.value.replace(/\D/g, '')) || 0 })}
                />
              </div>
              <label className="check inline">
                <input type="checkbox" role="switch" className="switch" checked={a.enabled} onChange={(e) => setAnalyser(ai, { enabled: e.target.checked })} />
                <span><b>Listening</b></span>
              </label>
              <button
                className="btn icon" aria-label={`Remove ${a.name}`} title="Remove analyser"
                onClick={() => set({ analysers: draft.analysers.filter((_, idx) => idx !== ai) })}
              >
                <Trash2 size={15} />
              </button>
            </div>
            {a.enabled && ip && (
              <p className="hint">On this H60, enter <span className="mono">{ip}</span> port <span className="mono">{a.port}</span>.</p>
            )}
            <label className="check">
              <input
                type="checkbox" role="switch" className="switch" checked={a.sendAck}
                onChange={(e) => setAnalyser(ai, { sendAck: e.target.checked })}
              />
              <span><b>Acknowledge each message</b><i>Leave off unless the analyser reports upload failures.</i></span>
            </label>

            <div className="sends-to">
              <span className="field-label">Sends to</span>
              {a.targets.length === 0 && <p className="warn">Nowhere yet, so this analyser's results are stored here but not sent on.</p>}
              {a.targets.map((t, ti) => (
                <div className="form-row target" key={t.id}>
                  <div className="grow">
                    <label className="field-label" htmlFor={`t-name-${ai}-${ti}`}>Name</label>
                    <input id={`t-name-${ai}-${ti}`} className="input" value={t.name} onChange={(e) => setTarget(ai, ti, { name: e.target.value })} />
                  </div>
                  <div className="grow">
                    <label className="field-label" htmlFor={`t-host-${ai}-${ti}`}>Host or IP address</label>
                    <input id={`t-host-${ai}-${ti}`} className="input mono" value={t.host} onChange={(e) => setTarget(ai, ti, { host: e.target.value })} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`t-port-${ai}-${ti}`}>Port</label>
                    <input
                      id={`t-port-${ai}-${ti}`} className="input short mono" inputMode="numeric" value={t.port}
                      onChange={(e) => setTarget(ai, ti, { port: Number(e.target.value.replace(/\D/g, '')) || 0 })}
                    />
                  </div>
                  <label className="check inline">
                    <input type="checkbox" role="switch" className="switch" checked={t.enabled} onChange={(e) => setTarget(ai, ti, { enabled: e.target.checked })} />
                    <span><b>Enabled</b></span>
                  </label>
                  <button
                    className="btn icon" aria-label={`Remove ${t.name}`} title="Remove"
                    onClick={() => setAnalyser(ai, { targets: a.targets.filter((_, idx) => idx !== ti) })}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              <button
                className="btn small"
                onClick={() => setAnalyser(ai, {
                  targets: [...a.targets, { id: `target-${Date.now()}`, name: 'Stellar Synapse', host: '127.0.0.1', port: 7999, enabled: true }]
                })}
              >
                <Plus size={14} /> Add destination
              </button>
            </div>
          </section>
        ))}
        {clashes.map((c) => <p className="warn" key={c}>{c} Give each analyser a port of its own.</p>)}
        <button className="btn" onClick={addAnalyser}><Plus size={15} /> Add analyser</button>
        <p className="hint">
          For Stellar Synapse, use the port of that analyser's instrument in Synapse, and host 127.0.0.1 when Synapse runs
          on this PC.
        </p>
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
          <button className="btn btn-primary" onClick={() => void save()} disabled={clashes.length > 0}>Save changes</button>
        </div>
      )}
    </section>
  )
}
