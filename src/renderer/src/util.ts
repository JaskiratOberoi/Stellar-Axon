import type { DeliveryState, Level, Observation } from '../../shared/types'

export function timeOf(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
  return sameDay ? time : `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ${time}`
}

export function dateTimeOf(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

export const LEVEL_LABEL: Record<Level, string> = { critical: 'Critical', abnormal: 'Abnormal', normal: 'Normal' }

export const DELIVERY_LABEL: Record<DeliveryState, string> = {
  pending: 'Sending',
  held: 'Held for review',
  forwarded: 'Sent',
  failed: 'Send failed',
  none: 'Not sent'
}

/** Strip the IPC wrapper Electron puts around a thrown error. */
export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const SUPER: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' }

/** 10^3/uL -> 10³/µL, as it is written on a report. */
export function prettyUnit(unit: string): string {
  return unit
    .replace(/10\^(\d+)/g, (_, d: string) => `10${[...d].map((c) => SUPER[c]).join('')}`)
    .replace(/uL/g, 'µL')
}

/** Analyser flag letters: H high, L low, R unreliable. They can combine ("RL"). */
export const isHigh = (flag: string): boolean => flag.includes('H')
export const isLow = (flag: string): boolean => flag.includes('L')
export const isSuspect = (flag: string): boolean => flag.includes('R')
export const isFlagged = (flag: string): boolean => flag !== '' && flag !== 'N'

export const notMeasured = (value: string): boolean => value === '---' || value === '***' || value === ''

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter((p) => !/^(dr|mr|mrs|ms)\.?$/i.test(p))
  return (parts[0]?.[0] ?? '').concat(parts.length > 1 ? parts[parts.length - 1][0] : '').toUpperCase()
}

/**
 * The three columns of the EDAN H60 "Result Details" screen, in its own order,
 * so a result can be checked line by line against the analyser.
 */
const SCREEN: Array<{ title: string; codes: string[] }> = [
  { title: 'White cells', codes: ['WBC', 'NEU#', 'NEU%', 'LYM#', 'LYM%', 'MON#', 'MON%', 'EOS#', 'EOS%', 'BAS#', 'BAS%', 'MLR'] },
  { title: 'Red cells and ratios', codes: ['RBC', 'HGB', 'HCT', 'MCV', 'MCH', 'MCHC', 'RDW_CV', 'RDW_SD', 'NLR', 'PLR', 'NRBC#', 'NRBC%'] },
  { title: 'Platelets and cell markers', codes: ['PLT', 'MPV', 'PDW', 'PCT', 'P_LCR', 'P_LCC', 'ALY#', 'ALY%', 'LIC#', 'LIC%', 'IG#', 'IG%'] }
]

const key = (code: string): string => code.replace(/^\*/, '').replace(/[-\s]/g, '_').toUpperCase()

export function screenColumns(observations: Observation[]): Array<{ title: string; rows: Observation[] }> {
  const used = new Set<number>()
  const columns = SCREEN.map((col) => ({
    title: col.title,
    rows: col.codes.flatMap((code) => {
      const o = observations.find((x) => key(x.code) === code)
      if (!o) return []
      used.add(o.id)
      return [o]
    })
  }))
  const rest = observations.filter((o) => !used.has(o.id))
  if (rest.length > 0) columns.push({ title: 'Other', rows: rest })
  return columns.filter((c) => c.rows.length > 0)
}
