import { EDAN_H60, cleanFlag, findParam } from './catalog'
import { hl7Now, hl7ToIso, hl7Unescape, parseSegments } from './hl7'

export interface ParsedObs {
  seq: number
  code: string
  valueType: string
  rawValue: string
  numeric: number | null
  unit: string
  refRange: string
  refLow: number | null
  refHigh: number | null
  flag: string
}

export interface ParsedGraph {
  code: string
  name: string
  mime: string
  data: Buffer
}

export interface ParsedSample {
  sampleId: string
  altSampleId: string
  patientId: string
  patientName: string
  sex: string
  measuredAt: string
  instrument: string
  controlId: string
  msh: string[]
  observations: ParsedObs[]
  graphs: ParsedGraph[]
  /** Free-text rows from the analyser (suspect flags, run mode, remarks). */
  messages: string[]
}

/** H60 run-sequence numbers are 1-3 digits; real barcodes are longer. */
const MIN_BARCODE_LEN = 5

/** "3.5-9.5", "3.50 - 9.50", "0~1" -> [low, high]. */
export function parseRange(range: string): [number | null, number | null] {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(?:-{1,2}|–|~|to)\s*(-?\d+(?:\.\d+)?)\s*$/i.exec(range || '')
  if (!m) return [null, null]
  return [Number(m[1]), Number(m[2])]
}

function firstNonNull(...fields: Array<string | undefined>): string {
  for (const f of fields) {
    const v = (f || '').split('^')[0].trim()
    if (v && v.toLowerCase() !== 'null') return v
  }
  return ''
}

/** The analyte mnemonic of an OBX: OBX-4 on the H60 (OBX-3 is a constant "0"). */
export function obxCode(seg: string[]): string {
  const sub = (seg[4] || '').split('^')[0].trim()
  if (sub && sub !== '0') return sub
  const id = (seg[3] || '').split('^')
  const alt = (id[1] || id[0] || '').trim()
  return alt === '0' ? '' : alt
}

const IMAGE_MIME: Record<string, string> = {
  BMP: 'image/bmp', PNG: 'image/png', JPG: 'image/jpeg', JPEG: 'image/jpeg', GIF: 'image/gif'
}

/** OBX-4 of a graph row: `WBC_PNG_BASE64` (the picture) or `WBC_PNG_BASE64_3` (raw plot data). */
const H60_GRAPH_SEGMENT = /^([A-Z0-9]+)_PNG_BASE64(_\d+)?$/

/** What each graph shows, in the order the Graphs tab lists them. */
const H60_GRAPH_NAMES: Record<string, string> = {
  WBC: 'WBC histogram',
  RBC: 'RBC histogram',
  PLT: 'PLT histogram',
  DIFF: 'DIFF scattergram',
  BASO: 'BASO scattergram'
}

/** Base64 of the eight-byte PNG signature. */
const PNG_BASE64_PREFIX = 'iVBORw0KGgo'

/** OBX-3 reads "1^R" on a result the analyser marks unreliable, "0" otherwise. */
function withSuspect(flag: string, obx3: string | undefined): string {
  const marked = (obx3 || '').split('^')[1]?.trim().toUpperCase() === 'R'
  return marked && !flag.includes('R') ? `R${flag}` : flag
}

/**
 * Parse an EDAN H60 `ORU^R01` (HL7 v2.4). Field map, from H60 frames captured
 * by Stellar Synapse (graphs and messages verified on 2026-12-14):
 *  - sample id in OBR-2 (a mis-set analyser parks the barcode in PID-2 instead);
 *  - analyte mnemonic in OBX-4, value OBX-5, escaped unit OBX-6, range OBX-7,
 *    H/L flag OBX-13, the unreliable mark as "1^R" in OBX-3;
 *  - "---" (not measured) and "***" (suppressed) appear as values;
 *  - with "transmit graphs as PNG" on, one `OBX||ST||<KEY>_PNG_BASE64|<PNG>`
 *    row per graph (WBC, RBC, PLT, DIFF, BASO);
 *  - the analyser's messages in OBR-12 and OBR-15, separated by "@".
 *
 * Unlike a results-only driver, nothing is discarded: non-numeric rows become
 * analyser messages and picture rows become graphs. ED-type OBX rows are also
 * accepted as graphs.
 */
/**
 * Is this the H60's connection check? Pressing the communication button on the
 * analyser sends a bare message header (MSH, ORU^R01) with no patient, order or
 * result rows. It is no result: Axon passes it on so the interfacing software
 * sees the link working, and does not list it.
 */
export function isConnectionCheck(body: Buffer): boolean {
  const types = parseSegments(body.toString('utf8')).map((seg) => (seg[0] || '').trim().toUpperCase()).filter(Boolean)
  return types.includes('MSH') && !types.some((t) => t === 'PID' || t === 'PV1' || t === 'OBR' || t === 'OBX')
}

export function parseEdanH60(body: Buffer): ParsedSample {
  const segments = parseSegments(body.toString('utf8'))
  const out: ParsedSample = {
    sampleId: '', altSampleId: '', patientId: '', patientName: '', sex: '', measuredAt: '',
    instrument: '', controlId: '', msh: [], observations: [], graphs: [], messages: []
  }
  let obr2 = ''
  let seq = 0

  for (const seg of segments) {
    const type = (seg[0] || '').toUpperCase()
    if (type === 'MSH') {
      out.msh = seg
      out.instrument = (seg[2] || '').split('^')[0].trim()
      out.controlId = (seg[9] || '').trim()
    } else if (type === 'PID') {
      out.patientId = firstNonNull(seg[2], seg[3], seg[4])
      const name = (seg[5] || '').split('^').map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== 'null')
      out.patientName = name.join(' ')
      const sex = (seg[8] || '').trim().toUpperCase()
      out.sex = ['M', 'F', 'O', 'U'].includes(sex) ? sex : ''
    } else if (type === 'OBR') {
      obr2 = (seg[2] || seg[3] || '').split('^')[0].trim()
      out.measuredAt = hl7ToIso(seg[7])
      // The analyser's own messages: "^Anisocytosis@Hypochromia" in OBR-12,
      // "^^Basophilia@WBC scattergram abnormal" in OBR-15.
      for (const field of [seg[12], seg[15]]) {
        for (const text of (field || '').split(/[\^@]/)) {
          const message = hl7Unescape(text.trim())
          if (message && !out.messages.includes(message)) out.messages.push(message)
        }
      }
    } else if (type === 'OBX') {
      const code = obxCode(seg)
      const valueType = (seg[2] || '').trim().toUpperCase()
      const raw = (seg[5] || '').trim()
      const picture = H60_GRAPH_SEGMENT.exec((seg[4] || '').trim())
      if (picture) {
        // `_3` companions are raw plot data, and a result re-sent from the
        // analyser's history carries the segment name with no picture.
        if (!picture[2] && raw.startsWith(PNG_BASE64_PREFIX)) {
          out.graphs.push({
            code: picture[1],
            name: H60_GRAPH_NAMES[picture[1]] ?? picture[1],
            mime: 'image/png',
            data: Buffer.from(raw, 'base64')
          })
        }
        continue
      }
      if (valueType === 'ED' || /\^base64\^/i.test(raw)) {
        const parts = raw.split('^')
        const data = parts[parts.length - 1] || ''
        if (data) {
          const kind = (parts[2] || '').toUpperCase()
          out.graphs.push({
            code: code || `GRAPH${out.graphs.length + 1}`,
            name: (seg[3] || '').split('^')[1]?.trim() || code || 'Graph',
            mime: IMAGE_MIME[kind] || 'image/bmp',
            data: Buffer.from(data, 'base64')
          })
        }
        continue
      }
      if (!code) continue
      const masked = raw === '---' || raw === '***' || raw === ''
      const numeric = masked || Number.isNaN(Number(raw)) ? null : Number(raw)
      if (numeric === null && !masked && !findParam(code)) {
        out.messages.push(code === raw ? raw : `${code}: ${hl7Unescape(raw)}`)
        continue
      }
      const refRange = (seg[7] || '').trim()
      const [refLow, refHigh] = parseRange(refRange)
      out.observations.push({
        seq: seq++,
        code,
        valueType: valueType || 'NM',
        rawValue: raw,
        numeric,
        unit: hl7Unescape((seg[6] || '').trim()),
        refRange,
        refLow,
        refHigh,
        flag: withSuspect(cleanFlag(seg[13]) || cleanFlag(seg[8]), seg[3])
      })
    } else if (type === 'NTE') {
      const text = hl7Unescape((seg[3] || '').trim())
      if (text) out.messages.push(text)
    }
  }

  const order = Object.keys(H60_GRAPH_NAMES)
  const rank = (code: string): number => (order.indexOf(code) < 0 ? order.length : order.indexOf(code))
  out.graphs.sort((a, b) => rank(a.code) - rank(b.code))

  const pid = out.patientId
  if (obr2.length < MIN_BARCODE_LEN && pid.length >= MIN_BARCODE_LEN) {
    out.sampleId = pid
    out.altSampleId = obr2
  } else {
    out.sampleId = obr2
    out.altSampleId = pid && pid !== obr2 ? pid : ''
  }
  return out
}

/** The arrow flags as their UTF-8 bytes, in the latin1 view rewriteEdited works on. */
const UP = Buffer.from('\u2191', 'utf8').toString('latin1')
const DOWN = Buffer.from('\u2193', 'utf8').toString('latin1')

/**
 * Produce the message to send downstream when results were edited: the
 * analyser's own message with only the edited OBX values replaced (OBX-5, the
 * value part of OBX-12, and the H/L flag in OBX-13 re-derived from the range the
 * analyser sent, written as arrows when the analyser uses arrows). Every other byte is left exactly as received.
 */
export function rewriteEdited(body: Buffer, edits: Map<string, string>): Buffer {
  if (edits.size === 0) return body
  // latin1 round-trips every byte, so untouched segments stay identical.
  const lines = body.toString('latin1').split('\r')
  const usesN = lines.some((l) => l.startsWith('OBX|') && cleanFlag(l.split('|')[13]) === 'N')
  // An analyser set to show arrows gets arrows back, as its own UTF-8 bytes.
  const usesArrows = lines.some((l) => l.startsWith('OBX|') && /[\u2191\u2193]/.test(Buffer.from(l.split('|')[13] || '', 'latin1').toString('utf8')))
  const [hi, lo] = usesArrows ? [UP, DOWN] : ['H', 'L']
  const out = lines.map((line) => {
    if (!line.startsWith('OBX|')) return line
    const f = line.split('|')
    const code = obxCode(f)
    const next = edits.get(code)
    if (next === undefined) return line
    f[5] = next
    if (f[12] && f[12].includes('^')) f[12] = next + f[12].slice(f[12].indexOf('^'))
    const [low, high] = parseRange(f[7] || '')
    const n = Number(next)
    if (f.length > 13 && low !== null && high !== null && !Number.isNaN(n)) {
      f[13] = n < low ? lo : n > high ? hi : usesN ? 'N' : ''
    }
    return f.join('|')
  })
  return Buffer.from(out.join('\r'), 'latin1')
}

/** Build an H60-style ORU^R01 for the simulator and tests. */
export function buildH60Message(opts: {
  sampleId: string
  patientId?: string
  patientName?: string
  sex?: 'M' | 'F' | 'O' | 'U'
  values: Record<string, number | string>
  /** Codes the analyser marks unreliable (R), as on its Result Details screen. */
  suspect?: string[]
  /** Histograms and scattergrams, sent downstream as ED-type OBX rows. */
  graphs?: Array<{ code: string; name: string; kind: 'BMP' | 'PNG' | 'JPG'; data: Buffer }>
  extraSegments?: string[]
  at?: Date
}): Buffer {
  const stamp = hl7Now(opts.at)
  const esc = (u: string): string => u.replace(/\^/g, '\\S\\')
  const lines: string[] = []
  lines.push(['MSH', '^~\\&', 'H60^4131', 'EDANLAB', '', '', stamp, '', 'ORU^R01', String(Date.now() % 100000), 'P', '2.4', '', '', '', '0', '', 'UTF8'].join('|'))
  lines.push(['PID', '1', opts.patientId ?? '', 'null ^0', '', opts.patientName ?? '', '', stamp.slice(0, 8), opts.sex ?? '0'].join('|'))
  lines.push(['OBR', '', opts.sampleId, '', 'EDANLAB^H60^Sample', '0', 'General', stamp].join('|'))
  for (const def of EDAN_H60) {
    const v = opts.values[def.code]
    if (v === undefined) continue
    const value = String(v)
    const n = Number(value)
    const range = Number.isNaN(n) ? '' : n < def.low ? 'L' : n > def.high ? 'H' : ''
    const flag = opts.suspect?.includes(def.code) ? `R${range}` : range
    const unit = esc(def.unit)
    lines.push(['OBX', '', 'NM', '0', def.code, value, unit, `${def.low}-${def.high}`, '0', '', '0', '', `${value}^${unit}`, flag].join('|'))
  }
  for (const g of opts.graphs ?? []) {
    // OBX-3 carries the identifier and display name ("WBC^WBC Histogram");
    // OBX-4 the mnemonic alone; OBX-5 the five-component HL7 ED value
    // (Source ^ Type ^ Subtype ^ Encoding ^ Data).
    const identifier = `${g.code}^${g.name}`
    const data = g.data.toString('base64')
    lines.push(['OBX', '', 'ED', identifier, g.code, `^IMAGE^${g.kind.toUpperCase()}^Base64^${data}`, '', '', '', '', '0', '', '', ''].join('|'))
  }
  for (const s of opts.extraSegments ?? []) lines.push(s)
  return Buffer.from(lines.join('\r') + '\r', 'utf8')
}
