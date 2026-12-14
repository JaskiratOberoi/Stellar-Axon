/**
 * Minimal HL7 v2 plumbing: MLLP framing and segment/field access.
 *
 * Messages are kept as raw bytes end to end so an unedited result can be
 * forwarded byte-for-byte; text decoding happens only for parsing and edits.
 */

export const VT = 0x0b
export const FS = 0x1c
export const CR = 0x0d

/** Wrap a message body in an MLLP envelope: <VT> body <FS><CR>. */
export function mllpFrame(body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([VT]), body, Buffer.from([FS, CR])])
}

/**
 * Incremental MLLP de-framer. Feed it socket chunks; it returns each complete
 * message body (without the envelope). Tolerates a missing leading <VT>, which
 * some analysers omit.
 */
export class MllpDecoder {
  private buf: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): Buffer[] {
    this.buf = Buffer.concat([this.buf, chunk])
    const out: Buffer[] = []
    for (;;) {
      const end = this.buf.indexOf(FS)
      if (end < 0) break
      let start = this.buf.lastIndexOf(VT, end)
      start = start < 0 ? 0 : start + 1
      const body = this.buf.subarray(start, end)
      let next = end + 1
      if (this.buf[next] === CR) next++
      this.buf = this.buf.subarray(next)
      if (body.length > 0) out.push(Buffer.from(body))
    }
    // Guard against a peer that never sends <FS>.
    if (this.buf.length > 16 * 1024 * 1024) this.buf = Buffer.alloc(0)
    return out
  }
}

/** Split a message body into segments, each split into fields on `|`. */
export function parseSegments(text: string): string[][] {
  return text
    .split(/\r\n|\r|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => s.split('|'))
}

/** Un-escape HL7 delimiter escapes in a field ("10\S\9/L" -> "10^9/L"). */
export function hl7Unescape(s: string): string {
  return s
    .replace(/\\S\\/g, '^')
    .replace(/\\T\\/g, '&')
    .replace(/\\R\\/g, '~')
    .replace(/\\F\\/g, '|')
    .replace(/\\E\\/g, '\\')
}

/** HL7 timestamp YYYYMMDDHHMMSS for "now". */
export function hl7Now(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** HL7 timestamp (YYYYMMDD[HHMM[SS]]) -> ISO string, or '' when unparseable. */
export function hl7ToIso(ts: string | undefined): string {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/.exec((ts || '').trim())
  if (!m) return ''
  const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

/** Build an ACK for a received message (MSA|AA|<control id>). */
export function buildAck(msh: string[]): Buffer {
  const controlId = msh[9] || ''
  const trigger = (msh[8] || '').split('^')[1] || 'R01'
  const version = msh[11] || '2.4'
  const lines = [
    ['MSH', '^~\\&', 'AXON', '', msh[2] || '', msh[3] || '', hl7Now(), '', `ACK^${trigger}`, controlId, 'P', version].join('|'),
    ['MSA', 'AA', controlId].join('|')
  ]
  return Buffer.from(lines.join('\r') + '\r', 'utf8')
}
