import { networkInterfaces } from 'node:os'
import { EventEmitter } from 'node:events'
import { connect } from 'node:net'
import { join } from 'node:path'
import type {
  Analyser, LogEntry, NetworkAddress, SampleDetail, SampleFilter, SampleSummary, Settings, Status, Target, TargetStatus
} from '../../shared/types'
import { ApiServer } from './api'
import { isConnectionCheck, parseEdanH60, rewriteEdited } from './edanH60'
import { Forwarder } from './forwarder'
import { mllpFrame } from './hl7'
import { Inbound } from './inbound'
import { evaluate } from './rules'
import { SettingsFile, problemsWith } from './settings'
import { buildShowcaseMessages, buildSimulated, type SimKind } from './simulator'
import { Store } from './store'

/**
 * Axon's engine: everything except the window. Emits 'changed' whenever the
 * UI should refresh. Has no Electron dependency so it can run under tests.
 */
const VIRTUAL_ADAPTER = /vEthernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale|zerotier|vpn|tap|tun|bluetooth/i

export class Engine extends EventEmitter {
  readonly store: Store
  private settingsFile: SettingsFile
  /** One listener per enabled analyser, keyed by the analyser's id. */
  private inbounds = new Map<string, Inbound>()
  private forwarder: Forwarder
  private api: ApiServer
  private changeTimer: NodeJS.Timeout | null = null
  private started = false
  private stopped = false
  private onLog: (kind: LogEntry['kind'], text: string) => void

  constructor(dataDir: string, version = '0.0.0', dbPath?: string) {
    super()
    this.settingsFile = new SettingsFile(dataDir)
    this.store = new Store(dbPath ?? join(dataDir, 'axon.db'))
    this.store.analyserName = (id) => this.analyser(id)?.name ?? ''
    // Results stored before Axon had more than one analyser came from the first one.
    const first = this.settingsFile.get().analysers[0]
    if (first) this.store.assignUnassigned(first.id)
    this.onLog = (kind, text) => {
      if (this.stopped) return
      this.store.log(kind, text)
      this.changed()
    }
    const onLog = this.onLog
    const onChange = (): void => this.changed()
    // Every analyser's targets, so results queued for one are sent even while it is switched off.
    const allTargets = (): Target[] => this.settingsFile.get().analysers.flatMap((a) => a.targets)
    this.forwarder = new Forwarder(this.store, allTargets, { onLog, onChange })
    this.api = new ApiServer(this.store, () => this.settingsFile.get().api.key, version, onLog)
  }

  private analyser(id: string): Analyser | undefined {
    return this.settingsFile.get().analysers.find((a) => a.id === id)
  }

  /**
   * Make the listeners match the settings: open one for each enabled analyser, move one
   * whose port changed, close those removed or switched off. One per analyser, never two.
   */
  private async syncListeners(): Promise<void> {
    const wanted = this.settingsFile.get().analysers.filter((a) => a.enabled)
    const ids = new Set(wanted.map((a) => a.id))
    for (const [id, inbound] of this.inbounds) {
      if (!ids.has(id)) {
        this.inbounds.delete(id)
        await inbound.stop()
      }
    }
    for (const a of wanted) {
      let inbound = this.inbounds.get(a.id)
      if (inbound && inbound.port === a.port) continue
      if (!inbound) {
        const id = a.id
        const name = (): string => this.analyser(id)?.name ?? 'Analyser'
        inbound = new Inbound(
          {
            onMessage: (body, from) => this.ingest(body, from, undefined, id),
            onLog: (kind, text) => this.onLog(kind, `${name()}: ${text}`),
            onChange: () => this.changed()
          },
          () => this.analyser(id)?.sendAck ?? false
        )
        this.inbounds.set(id, inbound)
      }
      await inbound.start(a.port)
    }
  }

  /** Coalesce bursts of updates into one UI refresh. */
  private changed(): void {
    if (this.changeTimer || this.stopped) return
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null
      this.emit('changed')
    }, 80)
  }

  /** Open the analyser port, the API and the send loop. Runs once; later calls do nothing. */
  async start(): Promise<void> {
    if (this.started || this.stopped) return
    this.started = true
    const s = this.settingsFile.get()
    await this.syncListeners()
    if (s.api.enabled) await this.api.start(s.api.port, s.api.network)
    this.forwarder.start()
  }

  private stopping: Promise<void> | null = null

  /** Close everything and the database. Safe to call more than once: later calls wait on the first. */
  stop(): Promise<void> {
    this.stopping ??= (async () => {
      this.stopped = true
      this.forwarder.stop()
      const listeners = [...this.inbounds.values()]
      this.inbounds.clear()
      await Promise.all(listeners.map((l) => l.stop()))
      await this.api.stop()
      if (this.changeTimer) clearTimeout(this.changeTimer)
      this.changeTimer = null
      this.removeAllListeners()
      this.store.close()
    })()
    return this.stopping
  }

  // ---- Intake ---------------------------------------------------------------

  /**
   * Record one analyser message, assess it, and forward or hold it. `analyserId` says which
   * configured analyser it came from; left out, it is the first one.
   */
  ingest(body: Buffer, from: string, receivedAt?: string, analyserId?: string): number {
    const source = analyserId ?? this.settingsFile.get().analysers[0]?.id ?? ''
    // The analyser's communication button: pass it on so the interfacing software
    // confirms the link, but it is not a result and is not listed. Returns 0.
    if (isConnectionCheck(body)) {
      const a = this.analyser(source)
      const what = `Connection check from ${a?.name ?? 'the analyser'}`
      this.store.log('info', `${what} received from ${from}`)
      void this.forwarder.passThrough(a?.targets ?? [], body, what).finally(() => this.changed())
      this.changed()
      return 0
    }
    const parsed = parseEdanH60(body)
    if (!parsed.sampleId) parsed.sampleId = '(no sample id)'
    const id = this.store.insertSample(parsed, body, receivedAt ?? new Date().toISOString(), source)
    const level = this.assess(id)
    const hold = this.settingsFile.get().hold
    const held = (level === 'critical' && (hold.critical || hold.abnormal)) || (level === 'abnormal' && hold.abnormal)
    if (held) {
      this.store.setDelivery(id, 'held')
      this.store.log('info', `Sample ${parsed.sampleId} received from ${from}: ${level}, held for review`)
    } else {
      this.enqueue(id)
      this.store.log('info', `Sample ${parsed.sampleId} received from ${from}: ${level}`)
    }
    this.changed()
    return id
  }

  /** Inject a batch of made-up samples with past timestamps so a reviewer has
   * something to look at: varied patients, every CBC pattern the rules
   * recognise, and histograms and a scattergram on each one. */
  seedShowcase(): number {
    const batch = buildShowcaseMessages()
    let added = 0
    for (const m of batch) {
      this.ingest(m.body, 'showcase', m.receivedAt)
      added++
    }
    this.store.log('info', `Loaded ${added} showcase sample${added === 1 ? '' : 's'}`)
    this.changed()
    return added
  }

  /** Run the rules on a sample's current values and store the outcome. */
  private assess(id: number): 'critical' | 'abnormal' | 'normal' {
    const prev = this.store.previousOf(id)
    const { level, alerts } = evaluate({
      observations: this.store.ruleObservations(id),
      messages: this.store.messagesOf(id),
      previous: prev ? { observations: this.store.ruleObservations(prev.id), at: prev.at, sameSample: prev.sameSample } : undefined
    })
    this.store.setAssessment(id, level, alerts)
    return level
  }

  /** Queue the sample's current version for every enabled target of the analyser it came from. */
  private enqueue(id: number): void {
    const raw = this.store.rawOf(id)
    if (!raw) return
    const edits = this.store.editedValues(id)
    const payload = edits.size > 0 ? rewriteEdited(raw, edits) : raw
    const at = new Date().toISOString()
    const source = this.analyser(this.store.analyserOf(id))
    if (!source) this.store.log('warn', `Sample ${id}: the analyser it came from is no longer set up, so it has nowhere to go`)
    for (const t of source?.targets ?? []) {
      if (t.enabled) this.store.addDelivery(id, t.id, t.name, edits.size > 0 ? 'edited' : 'original', payload, at)
    }
    this.store.setResendNeeded(id, false)
    this.store.refreshDelivery(id)
    if (this.started) this.forwarder.kick()
  }

  // ---- Review actions -------------------------------------------------------

  private must(id: number): SampleDetail {
    const sample = this.store.get(id)
    if (!sample) throw new Error('That sample no longer exists')
    return sample
  }

  private static who(user: string): string {
    const u = (user || '').trim()
    if (!u) throw new Error('Enter your name first, so the record shows who did this')
    return u
  }

  editResult(id: number, code: string, newValue: string, user: string, reason: string): SampleDetail {
    const who = Engine.who(user)
    const why = (reason || '').trim()
    if (!why) throw new Error('A reason is required for every change')
    const value = (newValue ?? '').trim()
    if (value === '' || Number.isNaN(Number(value))) throw new Error('Enter a number')
    const before = this.must(id)
    const obs = before.observations.find((o) => o.code === code)
    if (!obs) throw new Error(`This sample has no ${code} result`)
    if (obs.value === value) return before
    this.store.applyEdit(id, code, value, who, why, new Date().toISOString())
    this.assess(id)
    // Already sent (or queued) with the old value: the corrected version needs sending.
    if (before.delivery !== 'held' && before.deliveries.length > 0) this.store.setResendNeeded(id, true)
    this.store.log('info', `Sample ${before.sampleId}: ${code} changed ${obs.value} → ${value} by ${who} (${why})`)
    this.changed()
    return this.must(id)
  }

  markReviewed(id: number, user: string): SampleDetail {
    const who = Engine.who(user)
    const sample = this.must(id)
    this.store.markReviewed(id, who, new Date().toISOString())
    this.store.log('info', `Sample ${sample.sampleId} reviewed by ${who}`)
    this.changed()
    return this.must(id)
  }

  /** Send a held sample downstream (with any edits applied). */
  release(id: number, user: string): SampleDetail {
    const who = Engine.who(user)
    const sample = this.must(id)
    if (sample.delivery !== 'held') return sample
    this.store.setDelivery(id, 'none')
    this.store.markReviewed(id, who, new Date().toISOString())
    this.enqueue(id)
    this.store.log('info', `Sample ${sample.sampleId} released by ${who}`)
    this.changed()
    return this.must(id)
  }

  /** Send the current version again, e.g. a corrected result after an edit. */
  resend(id: number, user: string): SampleDetail {
    const who = Engine.who(user)
    const sample = this.must(id)
    if (sample.delivery === 'held') return this.release(id, who)
    this.enqueue(id)
    this.store.log('info', `Sample ${sample.sampleId} sent again by ${who}`)
    this.changed()
    return this.must(id)
  }

  // ---- Reads and settings ---------------------------------------------------

  listSamples(filter: SampleFilter): SampleSummary[] {
    return this.store.list(filter)
  }

  getSample(id: number): SampleDetail | null {
    return this.store.get(id)
  }

  getSettings(): Settings {
    return this.settingsFile.get()
  }

  async saveSettings(next: Settings): Promise<Settings> {
    const problems = problemsWith(this.settingsFile.preview(next))
    if (problems.length > 0) throw new Error(problems.join(' '))
    const before = this.settingsFile.get()
    const after = this.settingsFile.save(next)
    if (!this.started) return after
    await this.syncListeners()
    const apiChanged = after.api.enabled !== before.api.enabled || after.api.port !== before.api.port || after.api.network !== before.api.network
    if (apiChanged) {
      await this.api.stop()
      if (after.api.enabled) await this.api.start(after.api.port, after.api.network)
    }
    this.forwarder.kick()
    this.changed()
    return after
  }

  getStatus(): Status {
    const s = this.settingsFile.get()
    const targets = new Map(this.forwarder.status().map((t) => [t.id, t]))
    return {
      analysers: s.analysers.map((a) => {
        const inbound = this.inbounds.get(a.id)
        return {
          id: a.id, name: a.name, port: a.port, enabled: a.enabled,
          listening: !!inbound?.listening,
          connectedFrom: inbound?.analysers() ?? [],
          error: a.enabled ? inbound?.error ?? '' : 'Switched off',
          targets: a.targets.map((t) => targets.get(t.id)).filter((t): t is TargetStatus => !!t)
        }
      }),
      api: { listening: this.api.listening, port: s.api.port, error: s.api.enabled ? this.api.error : 'Switched off' },
      counts: this.store.counts()
    }
  }

  getLog(): LogEntry[] {
    return this.store.recentLog()
  }

  /** Send a made-up H60 result to Axon's own analyser port, exercising the real path. */
  /** This PC's IPv4 addresses, real adapters first, for typing into the analyser. */
  getAddresses(): NetworkAddress[] {
    const found: NetworkAddress[] = []
    for (const [adapter, list] of Object.entries(networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue
        found.push({ adapter, address: a.address, virtual: VIRTUAL_ADAPTER.test(adapter) })
      }
    }
    return found.sort((a, b) => Number(a.virtual) - Number(b.virtual) || a.adapter.localeCompare(b.adapter))
  }

  simulate(kind: SimKind, analyserId?: string): Promise<void> {
    const list = this.settingsFile.get().analysers.filter((a) => a.enabled)
    const target = list.find((a) => a.id === analyserId) ?? list[0]
    if (!target) return Promise.reject(new Error('No analyser is switched on in Settings, so there is no port to send to'))
    const port = target.port
    return new Promise((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port })
      socket.once('error', (e) => reject(new Error(`Could not reach Axon's analyser port ${port}: ${e.message}`)))
      socket.once('connect', () => {
        socket.end(mllpFrame(buildSimulated(kind)), () => resolve())
      })
    })
  }
}
