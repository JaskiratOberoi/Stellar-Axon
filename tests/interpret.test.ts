import { describe, expect, it } from 'vitest'
import { buildH60Message, parseEdanH60 } from '../src/main/core/edanH60'
import { interpret } from '../src/main/core/interpret'
import type { RuleObs } from '../src/main/core/rules'

const NORMAL: Record<string, number> = {
  WBC: 6.8, 'NEU#': 4.05, 'NEU%': 59.6, 'LYM#': 2.04, 'LYM%': 30.0, 'MON#': 0.48, 'MON%': 7.1,
  'EOS#': 0.19, 'EOS%': 2.8, 'BAS#': 0.03, 'BAS%': 0.5,
  RBC: 4.82, HGB: 142, HCT: 42.6, MCV: 88.4, MCH: 29.5, MCHC: 333, RDW_CV: 12.9, RDW_SD: 41.2,
  PLT: 268, MPV: 9.4, NLR: 1.99, 'NRBC%': 0, 'ALY%': 0.6, 'LIC%': 0.3
}

const read = (values: Record<string, number>, drop: string[] = []) => {
  const all: Record<string, number> = { ...NORMAL, ...values }
  for (const d of drop) delete all[d]
  const obs: RuleObs[] = parseEdanH60(buildH60Message({ sampleId: 'X', values: all })).observations.map((o) => ({
    code: o.code, numeric: o.numeric, unit: o.unit, refLow: o.refLow, refHigh: o.refHigh, flag: o.flag
  }))
  return interpret(obs)
}

describe('reading a count as patterns', () => {
  it('finds nothing in a normal count', () => {
    const r = read({})!
    expect(r.ok).toBe(true)
    expect(r.red.title).toBe('Normal red-cell profile')
    expect(r.white.title).toBe('Normal white-cell profile')
    expect(r.red.grid).toEqual({ col: 1, row: 0 })
    expect(r.white.grid).toEqual({ col: 1, row: 1 })
    expect(r.together).toEqual([])
    expect(r.followUp).toEqual([])
    expect(r.nlr?.band).toBe(1)
    expect(r.mentzer?.applied).toBe(false)
    // The usual step is the range the analyser sent with the NLR, so it agrees with the H and L flags.
    expect(r.nlr?.bands[1]).toMatchObject({ from: 0.78, to: 3.53 })
  })

  it('leans a microcytic anaemia with uneven cells towards iron deficiency', () => {
    // MCV 68 / RBC 4.1 = 16.6, RDW raised.
    const r = read({ HGB: 94, RBC: 4.1, HCT: 30, MCV: 68, MCH: 21, MCHC: 300, RDW_CV: 17.8, PLT: 432, PLR: 212 })!
    expect(r.red.title).toBe('Microcytic anaemia')
    expect(r.mentzer).toMatchObject({ applied: true, side: 'above', lean: 'iron' })
    expect(r.summary).toContain('lean towards iron deficiency')
    expect(r.followUp).toEqual(expect.arrayContaining(['Iron studies (ferritin)', 'Haemoglobin HPLC']))
  })

  it('leans small, even cells in raised numbers towards thalassaemia trait', () => {
    // MCV 64 / RBC 6.1 = 10.5, RDW within range.
    const r = read({ HGB: 118, RBC: 6.1, HCT: 39, MCV: 64, MCH: 19.5, MCHC: 305 })!
    expect(r.mentzer).toMatchObject({ applied: true, side: 'below', lean: 'trait' })
    expect(r.red.points[0]).toContain('thalassaemia trait')
  })

  it('reads low white cells with low platelets as the viral / dengue picture', () => {
    const r = read({ WBC: 2.8, 'NEU#': 1.0, 'NEU%': 35.7, 'LYM#': 1.5, 'LYM%': 53.6, 'MON%': 7.4, 'EOS%': 2.8, PLT: 58, NLR: 0.67, PLR: 38.7, HCT: 49 })!
    expect(r.together[0].title).toBe('Low white cells with low platelets')
    expect(r.together[0].meaning).toContain('NLR is low')
    expect(r.followUp).toContain('Dengue NS1 / IgM (if fever)')
    expect(r.platelet.title).toContain('thrombocytopenia')
  })

  it('reads neutrophilia with a markedly raised NLR as favouring bacterial infection', () => {
    const r = read({ WBC: 15.9, 'NEU#': 14, 'NEU%': 88, 'LYM#': 1.0, 'LYM%': 6.3, 'MON%': 3, 'EOS%': 2.2, NLR: 14 })!
    expect(r.white.title).toBe('Neutrophil-predominant leukocytosis')
    expect(r.nlr?.band).toBe(4)
    expect(r.together.map((t) => t.title)).toContain('Neutrophilia with a raised NLR')
    expect(r.followUp).toContain('CRP / procalcitonin')
  })

  it('does not call atypical lymphocytes reactive without naming a lymphoproliferative disorder', () => {
    const r = read({ 'ALY%': 4.2, 'ALY#': 0.29 })!
    const point = r.white.points.find((p) => p.startsWith('Atypical lymphocytes are flagged'))!
    expect(point).toContain('lymphoproliferative')
    expect(point).toContain('flow cytometry')
    expect(r.together.map((t) => t.title)).toEqual(['Raised or atypical lymphocytes'])
    expect(r.together[0].meaning).toContain('cannot tell reactive from abnormal lymphoid cells')
    expect(r.followUp).toContain('Peripheral smear')
    expect(JSON.stringify(r)).not.toContain('Reactive lymphocyte picture')
  })

  it('drops the "usually viral" lines when atypical lymphocytes are flagged', () => {
    // Sample 99137804's white cells (14 Dec 2026): relative lymphocytosis, low NLR, ALY 3.6%.
    const counts = { WBC: 9.08, 'NEU#': 3.59, 'NEU%': 39.7, 'LYM#': 4.91, 'LYM%': 54.0, 'MON#': 0.34, 'MON%': 3.7, 'EOS#': 0.22, 'EOS%': 2.4, 'BAS#': 0.02, 'BAS%': 0.2, NLR: 0.73 }
    const flagged = read({ ...counts, 'ALY%': 3.6, 'ALY#': 0.32 })!
    expect(flagged.white.title).toBe('Relative lymphocytosis')
    expect(flagged.white.meaning).toContain('a viral cause is not assumed')
    expect(JSON.stringify(flagged.white)).not.toMatch(/viral illness;|after a viral illness/)
    expect(flagged.white.points.find((p) => p.startsWith('NLR'))).toContain('read it with the note on them below')
    // Without the flag the usual wording stays.
    const plain = read(counts)!
    expect(plain.white.meaning).toContain('Often follows a viral illness')
    expect(plain.white.points.find((p) => p.startsWith('NLR'))).toContain('as during or after a viral illness')
  })

  it('reads lymphocytes above 5 x10^9/L as a lymphoproliferative disorder to rule out, not a viral picture', () => {
    // An elderly-CLL-like count: WBC 18, lymphocytes 14.2, mild anaemia.
    const r = read({ WBC: 18.0, 'NEU#': 3.1, 'NEU%': 17.2, 'LYM#': 14.2, 'LYM%': 78.9, 'MON#': 0.5, 'MON%': 2.8, 'EOS#': 0.15, 'EOS%': 0.8, 'BAS#': 0.05, 'BAS%': 0.3, NLR: 0.22, HGB: 112, 'ALY%': 3.1 })!
    expect(r.together.map((t) => t.title)).toContain('Marked lymphocytosis')
    const t = r.together.find((x) => x.title === 'Marked lymphocytosis')!
    expect(t.meaning).toContain('CLL')
    expect(t.meaning).toContain('more pressing')
    expect(r.followUp).toEqual(expect.arrayContaining(['Peripheral smear', 'Flow cytometry (if the cells look abnormal)']))
    expect(r.together.map((x) => x.title)).not.toContain('Raised or atypical lymphocytes')
  })

  it('works the NLR out from the counts when the analyser does not send it', () => {
    const r = read({}, ['NLR'])!
    const nlr = r.indices.find((x) => x.key === 'nlr')!
    expect(nlr.source).toBe('calculated')
    expect(nlr.text).toBe('1.99')
  })

  it('does not read an NLR that cannot be right', () => {
    const r = read({ NLR: -0.83 })!
    expect(r.indices.find((x) => x.key === 'nlr')?.source).toBe('calculated')
  })

  it('gives no reading when a core value is a failed run', () => {
    expect(read({ HGB: 0 })).toBeNull()
  })
})
