/**
 * Formatting and layout helpers shared by the review interface and the printed
 * report, so both show a result the same way.
 */
import type { Observation } from './types'

export function dateTimeOf(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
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

/** The three-by-three pattern squares a reading is placed on: labels[row][col]. */
export const RED_SQUARE = {
  labels: [
    ['Microcytosis, no anaemia', 'Normal red cells', 'Macrocytosis, no anaemia'],
    ['Microcytic anaemia', 'Normocytic anaemia', 'Macrocytic anaemia'],
    ['Raised Hb, small cells', 'Raised Hb', 'Raised Hb, large cells']
  ],
  cols: ['MCV low', 'MCV normal', 'MCV high'],
  rows: ['Hb normal', 'Hb low', 'Hb high'],
  normal: [0, 1] as [number, number]
}
export const WHITE_SQUARE = {
  labels: [
    ['Neutrophil leukocytosis', 'Mixed leukocytosis', 'Lymphocytosis'],
    ['Relative neutrophilia', 'Normal white cells', 'Relative lymphocytosis'],
    ['Leukopenia, lymphopenia', 'Leukopenia', 'Leukopenia, neutropenia']
  ],
  cols: ['Neutrophils lead', 'Balanced', 'Lymphocytes lead'],
  rows: ['Count high', 'Count normal', 'Count low'],
  normal: [1, 1] as [number, number]
}
