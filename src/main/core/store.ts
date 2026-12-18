import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type {
  Alert, Delivery, DeliveryState, Edit, Graph, Level, LogEntry, Observation, SampleDetail, SampleFilter,
  SampleSummary, Status
} from '../../shared/types'
import { HEADLINE_CODES, findParam } from './catalog'
import type { ParsedSample } from './edanH60'
import { interpret } from './interpret'
import type { AlertDraft, RuleObs } from './rules'

type Row = Record<string, unknown>
const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
const n = (v: unknown): number => Number(v ?? 0)
const nn = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

const SCHEMA = `
CREATE TABLE IF NOT EXISTS samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sample_id TEXT NOT NULL, alt_sample_id TEXT, patient_id TEXT, patient_name TEXT, sex TEXT,
  instrument TEXT, control_id TEXT, measured_at TEXT, received_at TEXT NOT NULL,
  level TEXT NOT NULL, delivery TEXT NOT NULL,
  reviewed_by TEXT DEFAULT '', reviewed_at TEXT DEFAULT '',
  edited INTEGER DEFAULT 0, resend_needed INTEGER DEFAULT 0,
  messages TEXT DEFAULT '[]', raw BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_samples_sample ON samples(sample_id);
CREATE INDEX IF NOT EXISTS ix_samples_patient ON samples(patient_id);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sample_pk INTEGER NOT NULL, seq INTEGER NOT NULL,
  code TEXT NOT NULL, value_type TEXT, original_value TEXT, value TEXT, numeric_value REAL,
  unit TEXT, ref_range TEXT, ref_low REAL, ref_high REAL, flag TEXT
);
CREATE INDEX IF NOT EXISTS ix_obs_sample ON observations(sample_pk);
CREATE TABLE IF NOT EXISTS graphs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sample_pk INTEGER NOT NULL, code TEXT, name TEXT, mime TEXT, data BLOB
);
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sample_pk INTEGER NOT NULL, rule_id TEXT, severity TEXT,
  title TEXT, message TEXT, action TEXT, codes TEXT
);
CREATE INDEX IF NOT EXISTS ix_alerts_sample ON alerts(sample_pk);
CREATE TABLE IF NOT EXISTS edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sample_pk INTEGER NOT NULL, code TEXT, old_value TEXT,
  new_value TEXT, user TEXT, reason TEXT, at TEXT
);
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sample_pk INTEGER NOT NULL, target_id TEXT, target_name TEXT,
  status TEXT, kind TEXT, attempts INTEGER DEFAULT 0, last_error TEXT DEFAULT '',
  created_at TEXT, sent_at TEXT DEFAULT '', response TEXT DEFAULT '', payload BLOB
);
CREATE INDEX IF NOT EXISTS ix_deliveries_status ON deliveries(status);
CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, text TEXT
);
`

export interface PendingDelivery {
  id: number
  samplePk: number
  targetId: string
  attempts: number
  payload: Buffer
}

/** SQLite-backed store. Path ':memory:' gives a throwaway database for tests. */
export class Store {
  private db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.db.exec(SCHEMA)
    // Added when Axon took more than one analyser; databases from before get it in place.
    const columns = (this.db.prepare('PRAGMA table_info(samples)').all() as Row[]).map((c) => s(c.name))
    if (!columns.includes('analyser_id')) this.db.exec("ALTER TABLE samples ADD COLUMN analyser_id TEXT NOT NULL DEFAULT ''")
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_samples_analyser ON samples(analyser_id)')
  }

  /** Turns an analyser id into its name as configured now; set by the engine. */
  analyserName: (id: string) => string = () => ''

  /** Give results stored before analysers had ids to the analyser they came from. */
  assignUnassigned(analyserId: string): number {
    return Number(this.stmt("UPDATE samples SET analyser_id = ? WHERE analyser_id = ''").run(analyserId).changes)
  }

  analyserOf(id: number): string {
    return s(this.one('SELECT analyser_id FROM samples WHERE id = ?', id)?.analyser_id)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.statements.clear()
    this.db.close()
  }

  /**
   * Compiled statements, reused instead of compiling each query on every call: Axon runs for
   * weeks, and fresh statements on every refresh only churn native memory. The SQL comes in
   * a fixed handful of shapes; the cap is a backstop, not something reached in use.
   */
  private statements = new Map<string, StatementSync>()
  private closed = false

  private stmt(sql: string): StatementSync {
    let st = this.statements.get(sql)
    if (!st) {
      if (this.statements.size >= 200) this.statements.clear()
      st = this.db.prepare(sql)
      this.statements.set(sql, st)
    }
    return st
  }

  private all(sql: string, ...params: Array<string | number | null | Uint8Array>): Row[] {
    return this.stmt(sql).all(...params) as Row[]
  }

  private one(sql: string, ...params: Array<string | number | null | Uint8Array>): Row | undefined {
    return this.stmt(sql).get(...params) as Row | undefined
  }

  private run(sql: string, ...params: Array<string | number | null | Uint8Array>): number {
    return Number(this.stmt(sql).run(...params).lastInsertRowid)
  }

  // ---- Samples --------------------------------------------------------------

  insertSample(parsed: ParsedSample, raw: Buffer, receivedAt: string, analyserId = ''): number {
    this.db.exec('BEGIN')
    try {
      const id = this.run(
        `INSERT INTO samples (sample_id, alt_sample_id, patient_id, patient_name, sex, instrument, control_id,
           measured_at, received_at, level, delivery, messages, raw, analyser_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal', 'none', ?, ?, ?)`,
        parsed.sampleId, parsed.altSampleId, parsed.patientId, parsed.patientName, parsed.sex,
        parsed.instrument, parsed.controlId, parsed.measuredAt, receivedAt, JSON.stringify(parsed.messages), raw, analyserId
      )
      for (const o of parsed.observations) {
        this.run(
          `INSERT INTO observations (sample_pk, seq, code, value_type, original_value, value, numeric_value,
             unit, ref_range, ref_low, ref_high, flag) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id, o.seq, o.code, o.valueType, o.rawValue, o.rawValue, o.numeric, o.unit, o.refRange, o.refLow, o.refHigh, o.flag
        )
      }
      for (const g of parsed.graphs) {
        this.run('INSERT INTO graphs (sample_pk, code, name, mime, data) VALUES (?, ?, ?, ?, ?)', id, g.code, g.name, g.mime, g.data)
      }
      this.db.exec('COMMIT')
      return id
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  setAssessment(id: number, level: Level, alerts: AlertDraft[]): void {
    this.run('DELETE FROM alerts WHERE sample_pk = ?', id)
    for (const a of alerts) {
      this.run(
        'INSERT INTO alerts (sample_pk, rule_id, severity, title, message, action, codes) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, a.ruleId, a.severity, a.title, a.message, a.action, JSON.stringify(a.codes)
      )
    }
    this.run('UPDATE samples SET level = ? WHERE id = ?', level, id)
  }

  setDelivery(id: number, delivery: DeliveryState): void {
    this.run('UPDATE samples SET delivery = ? WHERE id = ?', delivery, id)
  }

  markReviewed(id: number, user: string, at: string): void {
    this.run('UPDATE samples SET reviewed_by = ?, reviewed_at = ? WHERE id = ?', user, at, id)
  }

  setResendNeeded(id: number, needed: boolean): void {
    this.run('UPDATE samples SET resend_needed = ? WHERE id = ?', needed ? 1 : 0, id)
  }

  rawOf(id: number): Buffer | null {
    const r = this.one('SELECT raw FROM samples WHERE id = ?', id)
    return r ? Buffer.from(r.raw as Uint8Array) : null
  }

  ruleObservations(id: number): RuleObs[] {
    return this.all('SELECT code, numeric_value, unit, ref_low, ref_high, flag FROM observations WHERE sample_pk = ? ORDER BY seq', id)
      .map((r) => ({
        code: s(r.code), numeric: nn(r.numeric_value), unit: s(r.unit),
        refLow: nn(r.ref_low), refHigh: nn(r.ref_high), flag: s(r.flag)
      }))
  }

  messagesOf(id: number): string[] {
    const r = this.one('SELECT messages FROM samples WHERE id = ?', id)
    return r ? (JSON.parse(s(r.messages) || '[]') as string[]) : []
  }

  /**
   * The most recent earlier sample for the same patient, or an earlier run of
   * the same barcode. Patient matching needs a patient id distinct from the
   * barcode; without one only reruns are linked.
   */
  previousOf(id: number): { id: number; sampleId: string; at: string; sameSample: boolean } | null {
    const cur = this.one('SELECT sample_id, patient_id FROM samples WHERE id = ?', id)
    if (!cur) return null
    const sampleId = s(cur.sample_id)
    const patientId = s(cur.patient_id)
    const r = this.one(
      `SELECT id, sample_id, COALESCE(NULLIF(measured_at, ''), received_at) AS at FROM samples
       WHERE id < ? AND ((sample_id = ? AND sample_id != '') OR (patient_id = ? AND patient_id != ''))
       ORDER BY id DESC LIMIT 1`,
      id, sampleId, patientId
    )
    if (!r) return null
    return { id: n(r.id), sampleId: s(r.sample_id), at: s(r.at), sameSample: s(r.sample_id) === sampleId }
  }

  // ---- Edits ----------------------------------------------------------------

  /** Change a value, keeping the original and an audit record. Returns false if the code is unknown. */
  applyEdit(id: number, code: string, newValue: string, user: string, reason: string, at: string): boolean {
    const o = this.one('SELECT id, value, ref_low, ref_high, flag FROM observations WHERE sample_pk = ? AND code = ?', id, code)
    if (!o) return false
    const num = newValue.trim() === '' || Number.isNaN(Number(newValue)) ? null : Number(newValue)
    const low = nn(o.ref_low)
    const high = nn(o.ref_high)
    let flag = s(o.flag)
    // A value a person has confirmed is no longer the analyser's unreliable (R) one.
    if (num !== null && low !== null && high !== null) flag = num < low ? 'L' : num > high ? 'H' : flag === 'N' ? 'N' : ''
    else flag = flag.replace(/R/g, '')
    this.run('UPDATE observations SET value = ?, numeric_value = ?, flag = ? WHERE id = ?', newValue, num, flag, n(o.id))
    this.run(
      'INSERT INTO edits (sample_pk, code, old_value, new_value, user, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, code, s(o.value), newValue, user, reason, at
    )
    const anyEdited = this.one('SELECT COUNT(*) AS c FROM observations WHERE sample_pk = ? AND value != original_value', id)
    this.run('UPDATE samples SET edited = ? WHERE id = ?', n(anyEdited?.c) > 0 ? 1 : 0, id)
    return true
  }

  /** code -> current value, for every observation that differs from what the analyser sent. */
  editedValues(id: number): Map<string, string> {
    const m = new Map<string, string>()
    for (const r of this.all('SELECT code, value FROM observations WHERE sample_pk = ? AND value != original_value', id)) {
      m.set(s(r.code), s(r.value))
    }
    return m
  }

  // ---- Deliveries -----------------------------------------------------------

  addDelivery(samplePk: number, targetId: string, targetName: string, kind: 'original' | 'edited', payload: Buffer, at: string): void {
    this.run(
      `INSERT INTO deliveries (sample_pk, target_id, target_name, status, kind, created_at, payload)
       VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
      samplePk, targetId, targetName, kind, at, payload
    )
  }

  pendingDeliveries(targetId: string): PendingDelivery[] {
    return this.all(
      `SELECT id, sample_pk, target_id, attempts, payload FROM deliveries
       WHERE target_id = ? AND status IN ('pending', 'failed') ORDER BY id LIMIT 50`,
      targetId
    ).map((r) => ({
      id: n(r.id), samplePk: n(r.sample_pk), targetId: s(r.target_id), attempts: n(r.attempts),
      payload: Buffer.from(r.payload as Uint8Array)
    }))
  }

  deliverySent(id: number, at: string, response: string): void {
    this.run("UPDATE deliveries SET status = 'sent', sent_at = ?, response = ?, last_error = '', attempts = attempts + 1 WHERE id = ?", at, response, id)
  }

  deliveryFailed(id: number, error: string): void {
    this.run("UPDATE deliveries SET status = 'failed', last_error = ?, attempts = attempts + 1 WHERE id = ?", error, id)
  }

  /** Recompute a sample's delivery state from its delivery rows. */
  refreshDelivery(samplePk: number): DeliveryState {
    const cur = this.one('SELECT delivery FROM samples WHERE id = ?', samplePk)
    if (!cur || s(cur.delivery) === 'held') return 'held'
    const rows = this.all('SELECT status FROM deliveries WHERE sample_pk = ?', samplePk).map((r) => s(r.status))
    const state: DeliveryState =
      rows.length === 0 ? 'none'
        : rows.includes('failed') ? 'failed'
          : rows.includes('pending') ? 'pending'
            : 'forwarded'
    this.setDelivery(samplePk, state)
    return state
  }

  pendingCount(targetId: string): number {
    return n(this.one("SELECT COUNT(*) AS c FROM deliveries WHERE target_id = ? AND status IN ('pending', 'failed')", targetId)?.c)
  }

  // ---- Reads ----------------------------------------------------------------

  private summary(r: Row): SampleSummary {
    const id = n(r.id)
    const headline: SampleSummary['headline'] = {}
    for (const o of this.all(
      `SELECT code, value, flag FROM observations WHERE sample_pk = ? AND code IN (${HEADLINE_CODES.map(() => '?').join(',')})`,
      id, ...HEADLINE_CODES
    )) {
      headline[s(o.code)] = { value: s(o.value), flag: s(o.flag) }
    }
    const counts = this.one(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN severity = 'critical' THEN 1 ELSE 0 END) AS crit FROM alerts WHERE sample_pk = ?", id
    )
    return {
      id,
      sampleId: s(r.sample_id), patientId: s(r.patient_id), patientName: s(r.patient_name),
      measuredAt: s(r.measured_at), receivedAt: s(r.received_at),
      level: s(r.level) as Level, delivery: s(r.delivery) as DeliveryState,
      reviewedBy: s(r.reviewed_by), reviewedAt: s(r.reviewed_at),
      edited: n(r.edited) === 1, resendNeeded: n(r.resend_needed) === 1,
      alertCount: n(counts?.total), criticalCount: n(counts?.crit), headline,
      analyserId: s(r.analyser_id), analyser: this.analyserName(s(r.analyser_id))
    }
  }

  list(filter: SampleFilter): SampleSummary[] {
    const where: string[] = []
    const params: Array<string | number> = []
    switch (filter.view) {
      case 'critical': where.push("level = 'critical'"); break
      case 'abnormal': where.push("level IN ('critical', 'abnormal')"); break
      case 'held': where.push("delivery = 'held'"); break
      case 'unreviewed': where.push("reviewed_at = '' AND level != 'normal'"); break
      case 'failed': where.push("delivery = 'failed'"); break
    }
    const q = (filter.search || '').trim()
    if (q) {
      where.push('(sample_id LIKE ? OR patient_id LIKE ? OR patient_name LIKE ?)')
      params.push(`%${q}%`, `%${q}%`, `%${q}%`)
    }
    if (filter.analyser) {
      where.push('analyser_id = ?')
      params.push(filter.analyser)
    }
    const sql = `SELECT * FROM samples ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`
    return this.all(sql, ...params, Math.min(filter.limit ?? 300, 2000)).map((r) => this.summary(r))
  }

  get(id: number): SampleDetail | null {
    const r = this.one('SELECT * FROM samples WHERE id = ?', id)
    if (!r) return null
    const prev = this.previousOf(id)
    const prevValues = new Map<string, { value: string; numeric: number | null }>()
    if (prev) {
      for (const o of this.all('SELECT code, value, numeric_value FROM observations WHERE sample_pk = ?', prev.id)) {
        prevValues.set(s(o.code), { value: s(o.value), numeric: nn(o.numeric_value) })
      }
    }
    const observations: Observation[] = this.all('SELECT * FROM observations WHERE sample_pk = ? ORDER BY seq', id).map((o) => {
      const code = s(o.code)
      const def = findParam(code)
      const p = prevValues.get(code)
      return {
        id: n(o.id), seq: n(o.seq), code,
        name: def?.name ?? code, group: def?.group ?? 'Other', researchOnly: def?.researchOnly ?? false,
        valueType: s(o.value_type), originalValue: s(o.original_value), value: s(o.value),
        numeric: nn(o.numeric_value), unit: s(o.unit) || def?.unit || '',
        refRange: s(o.ref_range) || (def ? `${def.low}-${def.high}` : ''),
        refLow: nn(o.ref_low) ?? def?.low ?? null, refHigh: nn(o.ref_high) ?? def?.high ?? null,
        flag: s(o.flag), edited: s(o.value) !== s(o.original_value),
        previous: p && prev ? { value: p.value, numeric: p.numeric, at: prev.at, sampleId: prev.sampleId } : undefined
      }
    })
    const graphs: Graph[] = this.all('SELECT * FROM graphs WHERE sample_pk = ? ORDER BY id', id).map((g) => ({
      id: n(g.id), code: s(g.code), name: s(g.name), mime: s(g.mime),
      dataUrl: `data:${s(g.mime)};base64,${Buffer.from(g.data as Uint8Array).toString('base64')}`
    }))
    const alerts: Alert[] = this.all(
      "SELECT * FROM alerts WHERE sample_pk = ? ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, id", id
    ).map((a) => ({
      id: n(a.id), ruleId: s(a.rule_id), severity: s(a.severity) as Alert['severity'], title: s(a.title),
      message: s(a.message), action: s(a.action), codes: JSON.parse(s(a.codes) || '[]') as string[]
    }))
    const edits: Edit[] = this.all('SELECT * FROM edits WHERE sample_pk = ? ORDER BY id DESC', id).map((e) => ({
      id: n(e.id), code: s(e.code), oldValue: s(e.old_value), newValue: s(e.new_value),
      user: s(e.user), reason: s(e.reason), at: s(e.at)
    }))
    const deliveries: Delivery[] = this.all(
      'SELECT id, target_id, target_name, status, kind, attempts, last_error, created_at, sent_at, response FROM deliveries WHERE sample_pk = ? ORDER BY id DESC', id
    ).map((d) => ({
      id: n(d.id), targetId: s(d.target_id), targetName: s(d.target_name), status: s(d.status) as Delivery['status'],
      kind: s(d.kind) as Delivery['kind'], attempts: n(d.attempts), lastError: s(d.last_error),
      createdAt: s(d.created_at), sentAt: s(d.sent_at), response: s(d.response)
    }))
    return {
      ...this.summary(r),
      altSampleId: s(r.alt_sample_id), sex: s(r.sex), instrument: s(r.instrument),
      observations, analyserMessages: JSON.parse(s(r.messages) || '[]') as string[],
      graphs, alerts, reading: interpret(this.ruleObservations(id)), edits, deliveries,
      rawText: Buffer.from(r.raw as Uint8Array).toString('utf8').replace(/\r\n?/g, '\n').trim()
    }
  }

  findBySampleId(sampleId: string): number[] {
    return this.all('SELECT id FROM samples WHERE sample_id = ? ORDER BY id DESC', sampleId).map((r) => n(r.id))
  }

  counts(): Status['counts'] {
    const r = this.one(
      `SELECT COUNT(*) AS total,
        SUM(CASE WHEN level = 'critical' THEN 1 ELSE 0 END) AS critical,
        SUM(CASE WHEN level = 'abnormal' THEN 1 ELSE 0 END) AS abnormal,
        SUM(CASE WHEN delivery = 'held' THEN 1 ELSE 0 END) AS held,
        SUM(CASE WHEN reviewed_at = '' AND level != 'normal' THEN 1 ELSE 0 END) AS unreviewed,
        SUM(CASE WHEN delivery = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM samples`
    )
    const sent = this.one("SELECT COUNT(*) AS c FROM deliveries WHERE status = 'sent'")
    return {
      total: n(r?.total), critical: n(r?.critical), abnormal: n(r?.abnormal),
      held: n(r?.held), unreviewed: n(r?.unreviewed), failed: n(r?.failed), sent: n(sent?.c)
    }
  }

  // ---- Log ------------------------------------------------------------------

  log(kind: LogEntry['kind'], text: string): void {
    this.run('INSERT INTO log (at, kind, text) VALUES (?, ?, ?)', new Date().toISOString(), kind, text)
    this.run('DELETE FROM log WHERE id <= (SELECT MAX(id) FROM log) - 2000')
  }

  recentLog(limit = 200): LogEntry[] {
    return this.all('SELECT * FROM log ORDER BY id DESC LIMIT ?', limit).map((r) => ({
      id: n(r.id), at: s(r.at), kind: s(r.kind) as LogEntry['kind'], text: s(r.text)
    }))
  }
}
