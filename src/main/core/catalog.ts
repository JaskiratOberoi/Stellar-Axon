import type { ParamGroup } from '../../shared/types'

/**
 * What Axon knows about each parameter an analyser can send.
 *
 * `concept` is the analyser-independent meaning the rules work on, so a rule
 * written for "absolute neutrophil count" fires on NEU# from an EDAN H60 and on
 * Neu# from another vendor. `low`/`high` are fallback adult reference limits in
 * the analyser's own unit, used only when the analyser sends no range.
 */
export interface ParamDef {
  code: string
  name: string
  group: ParamGroup
  unit: string
  low: number
  high: number
  concept?: Concept
  /** Research-use-only on the analyser: reviewed, forwarded, but not a reportable result. */
  researchOnly?: boolean
}

export type Concept =
  | 'WBC' | 'ANC' | 'NEU_PCT' | 'ALC' | 'LYM_PCT' | 'MONO_ABS' | 'MONO_PCT' | 'EOS_ABS' | 'EOS_PCT'
  | 'BASO_ABS' | 'BASO_PCT' | 'RBC' | 'HGB' | 'HCT' | 'MCV' | 'MCH' | 'MCHC' | 'RDW_CV' | 'RDW_SD'
  | 'PLT' | 'MPV' | 'PDW' | 'PCT' | 'PLCR' | 'PLCC' | 'NLR' | 'PLR' | 'NRBC_ABS' | 'NRBC_PCT'
  | 'MLR'
  /** Immature granulocytes (Mindray IMG, Sysmex IG, EDAN IG). */
  | 'IMMATURE_GRAN_ABS' | 'IMMATURE_GRAN_PCT'
  /** Large immature cells (EDAN LIC): a separate, research-use population. */
  | 'LARGE_IMMATURE_ABS' | 'LARGE_IMMATURE_PCT'
  /** Reactive / atypical lymphocyte marker (Mindray HFC, EDAN ALY). */
  | 'REACTIVE_LYMPH_ABS' | 'REACTIVE_LYMPH_PCT'

const p = (
  code: string, name: string, group: ParamGroup, unit: string, low: number, high: number,
  concept?: Concept, researchOnly = false
): ParamDef => ({ code, name, group, unit, low, high, concept, researchOnly })

/**
 * EDAN H60 CBC+DIFF menu, matching the analyser's Result Details screen (36
 * parameters), with codes as transmitted in OBX-4. The units here are only the
 * fallback: the analyser can be set to 10^9/L + g/L or 10^3/uL + g/dL, and the
 * rules convert whichever unit arrives.
 */
export const EDAN_H60: ParamDef[] = [
  p('WBC', 'White blood cells', 'WBC', '10^9/L', 4.0, 10.0, 'WBC'),
  p('NEU#', 'Neutrophils (absolute)', 'WBC', '10^9/L', 2.0, 7.0, 'ANC'),
  p('NEU%', 'Neutrophils', 'WBC', '%', 40, 75, 'NEU_PCT'),
  p('LYM#', 'Lymphocytes (absolute)', 'WBC', '10^9/L', 1.0, 3.0, 'ALC'),
  p('LYM%', 'Lymphocytes', 'WBC', '%', 20, 45, 'LYM_PCT'),
  p('MON#', 'Monocytes (absolute)', 'WBC', '10^9/L', 0.2, 1.0, 'MONO_ABS'),
  p('MON%', 'Monocytes', 'WBC', '%', 2, 10, 'MONO_PCT'),
  p('EOS#', 'Eosinophils (absolute)', 'WBC', '10^9/L', 0.02, 0.5, 'EOS_ABS'),
  p('EOS%', 'Eosinophils', 'WBC', '%', 1, 6, 'EOS_PCT'),
  p('BAS#', 'Basophils (absolute)', 'WBC', '10^9/L', 0, 0.1, 'BASO_ABS'),
  p('BAS%', 'Basophils', 'WBC', '%', 0, 1, 'BASO_PCT'),
  p('IG#', 'Immature granulocytes (absolute)', 'WBC', '10^9/L', 0, 0.06, 'IMMATURE_GRAN_ABS'),
  p('IG%', 'Immature granulocytes', 'WBC', '%', 0, 0.6, 'IMMATURE_GRAN_PCT'),
  p('RBC', 'Red blood cells', 'RBC', '10^12/L', 3.8, 5.8, 'RBC'),
  p('HGB', 'Haemoglobin', 'RBC', 'g/L', 120, 170, 'HGB'),
  p('HCT', 'Haematocrit', 'RBC', '%', 36, 50, 'HCT'),
  p('MCV', 'Mean cell volume', 'RBC', 'fL', 80, 100, 'MCV'),
  p('MCH', 'Mean cell haemoglobin', 'RBC', 'pg', 27, 32, 'MCH'),
  p('MCHC', 'Mean cell Hb concentration', 'RBC', 'g/L', 315, 360, 'MCHC'),
  p('RDW_CV', 'Red cell distribution width (CV)', 'RBC', '%', 11.5, 14.5, 'RDW_CV'),
  p('RDW_SD', 'Red cell distribution width (SD)', 'RBC', 'fL', 35, 56, 'RDW_SD'),
  p('PLT', 'Platelets', 'PLT', '10^9/L', 150, 410, 'PLT'),
  p('MPV', 'Mean platelet volume', 'PLT', 'fL', 6.5, 12, 'MPV'),
  p('PDW', 'Platelet distribution width', 'PLT', 'fL', 9, 17, 'PDW'),
  p('PCT', 'Plateletcrit', 'PLT', '%', 0.108, 0.282, 'PCT'),
  p('P_LCR', 'Platelet large cell ratio', 'PLT', '%', 13, 43, 'PLCR'),
  p('P_LCC', 'Platelet large cell count', 'PLT', '10^9/L', 30, 90, 'PLCC'),
  p('NRBC#', 'Nucleated RBC (absolute)', 'RBC', '10^9/L', 0, 0.01, 'NRBC_ABS'),
  p('NRBC%', 'Nucleated RBC', 'RBC', '%', 0, 0.2, 'NRBC_PCT'),
  p('NLR', 'Neutrophil / lymphocyte ratio', 'Research', '', 0.78, 3.53, 'NLR', true),
  p('PLR', 'Platelet / lymphocyte ratio', 'Research', '', 50, 180, 'PLR', true),
  p('MLR', 'Monocyte / lymphocyte ratio', 'Research', '', 0, 0.5, 'MLR', true),
  p('ALY#', 'Atypical lymphocytes (absolute)', 'Research', '10^9/L', 0, 0.2, 'REACTIVE_LYMPH_ABS', true),
  p('ALY%', 'Atypical lymphocytes', 'Research', '%', 0, 2, 'REACTIVE_LYMPH_PCT', true),
  p('LIC#', 'Large immature cells (absolute)', 'Research', '10^9/L', 0, 0.2, 'LARGE_IMMATURE_ABS', true),
  p('LIC%', 'Large immature cells', 'Research', '%', 0, 2.5, 'LARGE_IMMATURE_PCT', true)
]

const norm = (code: string): string => code.replace(/^\*/, '').replace(/[-\s]/g, '_').toUpperCase()

const BY_CODE = new Map(EDAN_H60.map((d) => [norm(d.code), d]))

/** Look up a parameter by its wire code (tolerates `*ALY#`, `RDW-CV`, case). */
export function findParam(code: string): ParamDef | undefined {
  return BY_CODE.get(norm(code))
}

/**
 * Analyser flags as letters. The H60 shows H (high), L (low) and R (the result
 * is unreliable and needs review), alone or combined, e.g. "R L". Its display
 * setting can show ↑ and ↓ instead of H and L (manual 5.2.5); those are read as
 * H and L in case the analyser sends them that way too.
 */
export function cleanFlag(raw: string | undefined): string {
  return (raw || '').split('~')[0].replace(/↑/g, 'H').replace(/↓/g, 'L').toUpperCase().replace(/[^A-Z]/g, '')
}
export const flagHigh = (flag: string): boolean => flag.includes('H')
export const flagLow = (flag: string): boolean => flag.includes('L')
export const flagSuspect = (flag: string): boolean => flag.includes('R')
/** True when the flag marks the value as out of range or unreliable. */
export const flagAbnormal = (flag: string): boolean => flag !== '' && flag !== 'N'

/** Headline parameters shown on each worklist row. */
export const HEADLINE_CODES = ['WBC', 'HGB', 'PLT']
