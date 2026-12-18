/**
 * Types shared by the main process, the renderer and the external API.
 *
 * Pipeline: analyser -> Inbound (MLLP) -> parser -> rules -> store -> forwarder
 * (as the analyser) -> downstream interfacing software, with the review UI and
 * the HTTP API reading from the store.
 */

/** How much attention a sample needs. */
export type Level = 'critical' | 'abnormal' | 'normal'

/** Where a sample stands on its way downstream. */
export type DeliveryState = 'pending' | 'held' | 'forwarded' | 'failed' | 'none'

export type AlertSeverity = 'critical' | 'warning' | 'info'

export type ParamGroup = 'WBC' | 'RBC' | 'PLT' | 'Research' | 'Other'

export interface Observation {
  id: number
  seq: number
  /** Analyser mnemonic exactly as transmitted (WBC, NEU#, RDW_CV, ...). */
  code: string
  name: string
  group: ParamGroup
  /** Research-use-only on the analyser: shown for review, not a reportable result. */
  researchOnly: boolean
  valueType: string
  /** Value as the analyser sent it. Never changes. */
  originalValue: string
  /** Current value (differs from originalValue once edited). */
  value: string
  numeric: number | null
  unit: string
  refRange: string
  refLow: number | null
  refHigh: number | null
  /** Analyser flag letters: H high, L low, R unreliable; may combine, e.g. "RL". */
  flag: string
  edited: boolean
  /** Previous result for the same patient or the same sample (rerun), if any. */
  previous?: { value: string; numeric: number | null; at: string; sampleId: string }
}

export interface Graph {
  id: number
  code: string
  name: string
  mime: string
  /** data: URL, ready for an <img>. */
  dataUrl: string
}

export interface Alert {
  id: number
  ruleId: string
  severity: AlertSeverity
  title: string
  message: string
  /** What the lab should do about it (smear, reflex test, repeat, call). */
  action: string
  /** Parameter codes the rule looked at. */
  codes: string[]
}

/** One step of a ladder a calculated index is read on. */
export interface ReadingBand { from: number; to: number | null; label: string; meaning: string }

/** One cell line read as a pattern. */
export interface ReadingSection {
  key: 'red' | 'white' | 'platelet'
  title: string
  meaning: string
  ok: boolean
  /** What the extended parameters add, one sentence each. */
  points: string[]
  /** Where the result sits on the three-by-three pattern square; null for platelets. */
  grid: { col: 0 | 1 | 2; row: 0 | 1 | 2 } | null
  /** Parameter codes the reading rests on. */
  codes: string[]
}

export interface ReadingIndex {
  key: 'nlr' | 'plr' | 'mlr' | 'mentzer'
  label: string
  formula: string
  text: string
  /** Sent by the analyser, or worked out here from the counts. */
  source: 'analyser' | 'calculated'
  reading: string
  flag: boolean
}

export interface ReadingMentzer {
  value: number
  text: string
  cut: number
  mcv: string
  rbc: string
  /** False when the MCV is not low: the index is shown but not applied. */
  applied: boolean
  side: 'below' | 'above'
  lean: 'trait' | 'iron' | null
  headline: string
  reading: string
}

/** The count read as patterns: a guide for the reviewer, never a diagnosis, never sent downstream. */
export interface Reading {
  red: ReadingSection
  white: ReadingSection
  platelet: ReadingSection
  indices: ReadingIndex[]
  mentzer: ReadingMentzer | null
  nlr: { value: number; text: string; band: number; bands: ReadingBand[] } | null
  /** Pictures the three cell lines make together. */
  together: Array<{ title: string; meaning: string }>
  /** Tests that usually settle the question, at the doctor's discretion. */
  followUp: string[]
  summary: string
  ok: boolean
}

export interface Edit {
  id: number
  code: string
  oldValue: string
  newValue: string
  user: string
  reason: string
  at: string
}

export interface Delivery {
  id: number
  targetId: string
  targetName: string
  status: 'pending' | 'sent' | 'failed'
  /** original = byte-for-byte analyser message; edited = values replaced. */
  kind: 'original' | 'edited'
  attempts: number
  lastError: string
  createdAt: string
  sentAt: string
  response: string
}

export interface SampleSummary {
  id: number
  sampleId: string
  patientId: string
  patientName: string
  measuredAt: string
  receivedAt: string
  level: Level
  delivery: DeliveryState
  reviewedBy: string
  reviewedAt: string
  edited: boolean
  /** Edited after it was last sent downstream. */
  resendNeeded: boolean
  alertCount: number
  criticalCount: number
  /** Which configured analyser it came from (its id), and that analyser's name now. */
  analyserId: string
  analyser: string
  /** A few headline values for the worklist row. */
  headline: Record<string, { value: string; flag: string }>
}

export interface SampleDetail extends SampleSummary {
  altSampleId: string
  sex: string
  instrument: string
  observations: Observation[]
  /** Free-text messages / suspect flags sent by the analyser. */
  analyserMessages: string[]
  graphs: Graph[]
  alerts: Alert[]
  /** Null when haemoglobin, MCV, white cells or platelets are missing or cannot be right. */
  reading: Reading | null
  edits: Edit[]
  deliveries: Delivery[]
  /** Raw analyser message, segments separated by newlines, for inspection. */
  rawText: string
}

export interface Target {
  id: string
  name: string
  host: string
  port: number
  enabled: boolean
}

/**
 * One analyser connected to Axon. Each has a port of its own on this PC, so results are
 * told apart by where they arrive rather than by an address that may change, and its own
 * destinations: an H60 on port 11000 can go to Synapse 11001 while another on 11002 goes
 * to Synapse 11003.
 */
export interface Analyser {
  id: string
  name: string
  /** Port on this PC the analyser connects to. */
  port: number
  /** Off: Axon does not listen for this analyser (its queued results are still sent). */
  enabled: boolean
  /** Reply ACK^R01 to the analyser. Off by default (Synapse does not ACK the H60). */
  sendAck: boolean
  /** Where this analyser's results are sent, and only this analyser's. */
  targets: Target[]
}

export interface Settings {
  analysers: Analyser[]
  hold: {
    /** Keep critical samples in Axon until a reviewer releases them. */
    critical: boolean
    /** Keep abnormal (and critical) samples in Axon until released. */
    abnormal: boolean
  }
  api: {
    enabled: boolean
    port: number
    /** false = this PC only (127.0.0.1); true = reachable on the network. */
    network: boolean
    key: string
  }
  reviewer: string
}

export interface TargetStatus {
  id: string
  name: string
  connected: boolean
  lastError: string
  pending: number
}

export interface AnalyserStatus {
  id: string
  name: string
  port: number
  enabled: boolean
  listening: boolean
  /** Addresses of the analysers connected right now. */
  connectedFrom: string[]
  error: string
  targets: TargetStatus[]
}

export interface Status {
  analysers: AnalyserStatus[]
  api: { listening: boolean; port: number; error: string }
  counts: { total: number; critical: number; abnormal: number; held: number; unreviewed: number; failed: number; sent: number }
}

/** An address other devices on the network can reach this PC at. */
export interface NetworkAddress {
  /** Adapter name as Windows shows it (Ethernet, Wi-Fi, ...). */
  adapter: string
  address: string
  /** A software adapter (VPN, virtual machine, WSL) the analyser is unlikely to be on. */
  virtual: boolean
}

export interface LogEntry {
  id: number
  at: string
  kind: 'info' | 'warn' | 'error'
  text: string
}

export interface SampleFilter {
  view?: 'all' | 'critical' | 'abnormal' | 'held' | 'unreviewed' | 'failed'
  search?: string
  /** Only results from this analyser (its id). */
  analyser?: string
  limit?: number
}

/** Contract exposed to the renderer through the preload bridge. */
export interface AxonApi {
  listSamples(filter: SampleFilter): Promise<SampleSummary[]>
  getSample(id: number): Promise<SampleDetail | null>
  editResult(id: number, code: string, newValue: string, user: string, reason: string): Promise<SampleDetail>
  markReviewed(id: number, user: string): Promise<SampleDetail>
  release(id: number, user: string): Promise<SampleDetail>
  resend(id: number, user: string): Promise<SampleDetail>
  getSettings(): Promise<Settings>
  saveSettings(settings: Settings): Promise<Settings>
  getStatus(): Promise<Status>
  getLog(): Promise<LogEntry[]>
  /** This PC's current IPv4 addresses, read afresh on every call. */
  getAddresses(): Promise<NetworkAddress[]>
  /** Send a made-up result into one analyser's port (the first one when none is named). */
  simulate(kind: 'normal' | 'abnormal' | 'critical' | 'dengue' | 'suspect' | 'faulty', analyserId?: string): Promise<void>
  /** Load a batch of varied made-up samples with histograms and a scattergram, so
   * someone trying Axon out has something to review. Returns how many were added. */
  seedShowcase(): Promise<number>
  /** Save one sample's report (results, graphs, reading) as a PDF where the reviewer
   * chooses. Returns the saved file's path, or null if they cancelled. */
  exportReport(id: number): Promise<string | null>
  onChanged(cb: () => void): () => void
}
