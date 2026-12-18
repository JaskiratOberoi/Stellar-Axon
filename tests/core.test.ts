import { describe, expect, it } from 'vitest'
import { buildH60Message, parseEdanH60, parseRange, rewriteEdited } from '../src/main/core/edanH60'
import { MllpDecoder, mllpFrame } from '../src/main/core/hl7'
import { evaluate, type RuleObs } from '../src/main/core/rules'

const NORMAL: Record<string, number> = {
  WBC: 6.8, 'NEU#': 4.05, 'NEU%': 59.6, 'LYM#': 2.04, 'LYM%': 30.0, 'MON#': 0.48, 'MON%': 7.1,
  'EOS#': 0.19, 'EOS%': 2.8, 'BAS#': 0.03, 'BAS%': 0.5,
  RBC: 4.82, HGB: 142, HCT: 42.6, MCV: 88.4, MCH: 29.5, MCHC: 333, RDW_CV: 12.9, RDW_SD: 41.2,
  PLT: 268, MPV: 9.4, NLR: 1.99, 'NRBC%': 0, 'ALY%': 0.6, 'LIC%': 0.3
}

const obsOf = (values: Record<string, number>): RuleObs[] =>
  parseEdanH60(buildH60Message({ sampleId: 'X', values })).observations.map((o) => ({
    code: o.code, numeric: o.numeric, unit: o.unit, refLow: o.refLow, refHigh: o.refHigh, flag: o.flag
  }))

const ids = (values: Record<string, number>, previous?: Record<string, number>, messages: string[] = []) => {
  const out = evaluate({
    observations: obsOf({ ...NORMAL, ...values }),
    messages,
    previous: previous ? { observations: obsOf({ ...NORMAL, ...previous }), at: '', sameSample: false } : undefined
  })
  return { level: out.level, rules: out.alerts.map((a) => a.ruleId) }
}

describe('MLLP framing', () => {
  it('reassembles messages split across chunks and several per chunk', () => {
    const a = Buffer.from('MSH|a\rOBX|1\r')
    const b = Buffer.from('MSH|b\r')
    const stream = Buffer.concat([mllpFrame(a), mllpFrame(b)])
    const d = new MllpDecoder()
    const got = [...d.push(stream.subarray(0, 5)), ...d.push(stream.subarray(5, 20)), ...d.push(stream.subarray(20))]
    expect(got.map(String)).toEqual([a.toString(), b.toString()])
  })

  it('accepts a message with no leading VT', () => {
    const d = new MllpDecoder()
    expect(d.push(Buffer.concat([Buffer.from('MSH|x\r'), Buffer.from([0x1c, 0x0d])])).map(String)).toEqual(['MSH|x\r'])
  })
})

describe('EDAN H60 parser', () => {
  // Shape of a real H60 frame as documented in Stellar Synapse's driver.
  const real = [
    'MSH|^~\\&|H60^4131|EDANLAB|||20261213101500||ORU^R01|17|P|2.4||||0||UTF8',
    'PID|7|8829820|null ^0||||0',
    'OBR||12||EDANLAB^H60^Sample|0|General|20261213101455',
    'OBX||NM|0|WBC|2.80|10\\S\\9/L|3.50-9.50|0||0||2.80^10\\S\\9/L|L',
    'OBX||NM|0|HGB|131|g/L|130-175|0||0||131^g/L|',
    'OBX||NM|0|P_LCR|---|%|13.0-43.0|0||0||---^%|',
    'OBX||ST|0|Remark|Platelet Clump?||||||',
    'OBX||ED|0^WBC DIFF Scattergram|DIFF|^Image^PNG^Base64^aGVsbG8=||||||'
  ].join('\r')
  const p = parseEdanH60(Buffer.from(real))

  it('takes the barcode from PID-2 when OBR-2 is only a run number', () => {
    expect(p.sampleId).toBe('8829820')
    expect(p.altSampleId).toBe('12')
    expect(p.instrument).toBe('H60')
    expect(p.measuredAt).not.toBe('')
  })

  it('reads code, value, unescaped unit, range and flag', () => {
    const wbc = p.observations.find((o) => o.code === 'WBC')!
    expect(wbc).toMatchObject({ numeric: 2.8, unit: '10^9/L', refLow: 3.5, refHigh: 9.5, flag: 'L' })
    expect(p.observations.find((o) => o.code === 'HGB')!.flag).toBe('')
  })

  it('keeps unmeasured cells, analyser messages and graphs instead of dropping them', () => {
    expect(p.observations.find((o) => o.code === 'P_LCR')).toMatchObject({ rawValue: '---', numeric: null })
    expect(p.messages).toEqual(['Remark: Platelet Clump?'])
    expect(p.graphs).toHaveLength(1)
    expect(p.graphs[0]).toMatchObject({ code: 'DIFF', mime: 'image/png' })
    expect(p.graphs[0].data.toString()).toBe('hello')
  })

  // Shape of the frames the H60 sends with "transmit graphs as PNG" on (2026-12-14).
  it('reads PNG graphs, the unreliable mark in OBX-3 and the messages in OBR', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR')]).toString('base64')
    const g = parseEdanH60(Buffer.from([
      'MSH|^~\\&|H60^8325|EDANLAB|||20261214125421||ORU^R01|27|P|2.4||||0||UTF8',
      'PID|1|8829820|null ^0|||||0',
      'OBR||3||EDANLAB^H60^Sample|0|General|20261214125217|19700101053000|0||0|^Anisocytosis@Hypochromia||20261214125131|^^Basophilia@WBC scattergram abnormal|||service',
      'OBX||NM|0|WBC|5.67|10\\S\\9/L|3.50-9.50|0||0||5.67^10\\S\\9/L',
      'OBX||NM|1^R|NEU#|1.77|10\\S\\9/L|1.80-6.30|2||0||1.77^10\\S\\9/L|L',
      'OBX||NM|1^R|LYM#|2.70|10\\S\\9/L|1.10-3.20|0||0||2.7^10\\S\\9/L',
      `OBX||ST||PLT_PNG_BASE64|${png}`,
      `OBX||ST||WBC_PNG_BASE64|${png}`,
      'OBX||ST||WBC_PNG_BASE64_3|AAAAAAAAAAAAAAAA',
      'OBX||ST||RBC_PNG_BASE64|',
      `OBX||ST||DIFF_PNG_BASE64|${png}`
    ].join('\r')))
    expect(g.graphs.map((x) => x.code)).toEqual(['WBC', 'PLT', 'DIFF'])
    expect(g.graphs[0]).toMatchObject({ name: 'WBC histogram', mime: 'image/png' })
    expect(g.observations.map((o) => `${o.code}:${o.flag}`)).toEqual(['WBC:', 'NEU#:RL', 'LYM#:R'])
    expect(g.messages).toEqual(['Anisocytosis', 'Hypochromia', 'Basophilia', 'WBC scattergram abnormal'])
  })

  it('parses range formats', () => {
    expect(parseRange('3.50-9.50')).toEqual([3.5, 9.5])
    expect(parseRange('0 ~ 1')).toEqual([0, 1])
    expect(parseRange('n/a')).toEqual([null, null])
  })
})

describe('arrow flags (the H60 display setting that shows ↑ and ↓ for H and L)', () => {
  const arrows = [
    'MSH|^~\\&|H60^4131|EDANLAB|||20261213101500||ORU^R01|17|P|2.4||||0||UTF8',
    'PID|7|8829820|null ^0||||0',
    'OBR||12||EDANLAB^H60^Sample|0|General|20261213101455',
    'OBX||NM|0|WBC|2.80|10\\S\\9/L|3.50-9.50|0||0||2.80^10\\S\\9/L|↓',
    'OBX||NM|0|PLT|412|10\\S\\9/L|125-350|0||0||412^10\\S\\9/L|↑',
    'OBX||NM|1^R|LYM%|61.0|%|20.0-50.0|0||0||61.0^%|↑',
    'OBX||NM|0|HGB|131|g/L|115-175|0||0||131^g/L|'
  ].join('\r')
  const body = Buffer.from(arrows, 'utf8')

  it('reads ↑ as H and ↓ as L, keeping the unreliable mark', () => {
    const flags = Object.fromEntries(parseEdanH60(body).observations.map((o) => [o.code, o.flag]))
    expect(flags).toMatchObject({ WBC: 'L', PLT: 'H', 'LYM%': 'RH', HGB: '' })
  })

  it('writes arrows back when an edit moves a value across its range', () => {
    const out = rewriteEdited(body, new Map([['WBC', '5.10'], ['HGB', '190']])).toString('utf8').split('\r')
    expect(out.find((l) => l.includes('|WBC|'))!.split('|')[13]).toBe('')
    expect(out.find((l) => l.includes('|HGB|'))!.split('|')[13]).toBe('↑')
    // Untouched rows keep their bytes.
    expect(out.find((l) => l.includes('|PLT|'))).toBe(arrows.split('\r')[4])
  })
})

describe('edited message', () => {
  const raw = buildH60Message({ sampleId: 'S1', values: NORMAL })

  it('is byte-identical when nothing was edited', () => {
    expect(rewriteEdited(raw, new Map()).equals(raw)).toBe(true)
  })

  it('changes only the edited OBX and re-derives its flag', () => {
    const out = rewriteEdited(raw, new Map([['PLT', '95']]))
    const before = raw.toString().split('\r')
    const after = out.toString().split('\r')
    const changed = after.filter((l, i) => l !== before[i])
    expect(changed).toHaveLength(1)
    expect(changed[0]).toContain('|PLT|95|')
    expect(changed[0]).toContain('|95^10\\S\\9/L|L')
    expect(parseEdanH60(out).observations.find((o) => o.code === 'PLT')).toMatchObject({ numeric: 95, flag: 'L' })
  })
})

describe('rules from the lectures', () => {
  it('passes a normal count with no alerts', () => {
    expect(ids({})).toEqual({ level: 'normal', rules: [] })
  })

  it('flags ANC below 500 as critical', () => {
    const r = ids({ WBC: 0.9, 'NEU#': 0.3, PLT: 60, HGB: 89 })
    expect(r.level).toBe('critical')
    expect(r.rules).toEqual(expect.arrayContaining(['anc-critical', 'wbc-critical-low', 'plt-smear', 'pancytopenia']))
  })

  it('treats ANC below 1,000 as critical only when it is falling', () => {
    expect(ids({ 'NEU#': 0.8 }).level).toBe('abnormal')
    expect(ids({ 'NEU#': 0.8 }, { 'NEU#': 1.4 }).level).toBe('critical')
  })

  it('flags platelets below 20,000, WBC above 25,000 and Hb below 7 g/dL (sent in g/L)', () => {
    expect(ids({ PLT: 14 }).rules).toContain('plt-critical')
    expect(ids({ WBC: 32.6 }).rules).toContain('wbc-critical-high')
    expect(ids({ HGB: 68 }).rules).toContain('hgb-critical')
    expect(ids({ HGB: 72 }).rules).not.toContain('hgb-critical')
  })

  it('flags haematocrit 20% above the previous result', () => {
    expect(ids({ HCT: 49 }, { HCT: 40 }).rules).toContain('haemoconcentration')
    expect(ids({ HCT: 45 }, { HCT: 40 }).rules).not.toContain('haemoconcentration')
  })

  it('recognises the dengue pattern and prompt', () => {
    const r = ids({ WBC: 2.8, PLT: 58, 'ALY%': 7.7 })
    expect(r.rules).toEqual(expect.arrayContaining(['pattern-dengue', 'reactive-dengue', 'plt-smear']))
  })

  it('names a lymphoproliferative disorder beside reactive cells when ALY is raised', () => {
    const out = evaluate({ observations: obsOf({ ...NORMAL, 'ALY%': 4.2 }), messages: [] })
    const a = out.alerts.find((x) => x.ruleId === 'reactive-lymph')!
    expect(a.title).toBe('Atypical lymphocytes flagged')
    expect(a.action).toContain('lymphoproliferative')
    expect(a.action).toContain('flow cytometry')
  })

  it('asks for a lymphoproliferative disorder to be ruled out above 5,000 lymphocytes/µL', () => {
    const cll = { WBC: 18.0, 'NEU#': 3.1, 'NEU%': 17.2, 'LYM#': 14.2, 'LYM%': 78.9, 'MON%': 2.8, 'EOS%': 0.8, 'BAS%': 0.3, NLR: 0.22 }
    expect(ids(cll).rules).toContain('lymphocytosis-marked')
    expect(ids({ 'LYM#': 4.6 }).rules).not.toContain('lymphocytosis-marked')
  })

  it('recognises the malaria pattern', () => {
    expect(ids({ PLT: 110, HGB: 98 }).rules).toContain('pattern-malaria')
  })

  it('separates iron deficiency from thalassaemia trait on the indices', () => {
    expect(ids({ HGB: 94, MCV: 69.5, MCHC: 300, RDW_CV: 21.5 }).rules).toContain('microcytic-hypochromic')
    expect(ids({ MCV: 66, MCHC: 330, RDW_CV: 13.5 }).rules).toContain('microcytic-only')
  })

  it('alerts on NLR above 10, immature cells and analyser messages', () => {
    expect(ids({ 'NEU#': 14, 'NEU%': 88, 'LYM#': 1.0, 'LYM%': 6.3, 'MON%': 3, 'EOS%': 2.2, WBC: 15.9, NLR: 14 }).rules).toContain('nlr-high')
    expect(ids({ 'IG%': 5.6 }).rules).toContain('left-shift')
    expect(ids({ 'LIC%': 5.6 }).rules).toContain('large-immature')
    expect(ids({}, undefined, ['Platelet Clump?'])).toEqual({ level: 'abnormal', rules: ['analyser-message'] })
  })

  it('does not raise the level for an out-of-range research-only parameter alone', () => {
    expect(ids({ PLT: 400, PLR: 196 }).level).toBe('normal')
  })
})

describe('the H60 Result Details screen (sample 10, 2026-12-11)', () => {
  // The analyser was set to 10^3/uL and g/dL, with the differential marked R.
  const frame = [
    'MSH|^~\\&|H60^4131|EDANLAB|||20261211101500||ORU^R01|18|P|2.4||||0||UTF8',
    'OBR||10||EDANLAB^H60^Sample|0|General|20261211101455',
    'OBX||NM|0|WBC|5.60|10\\S\\3/uL|4.00-10.00|0||0||5.60^10\\S\\3/uL|',
    'OBX||NM|0|NEU#|4.12|10\\S\\3/uL|2.00-7.00|0||0||4.12^10\\S\\3/uL|R',
    'OBX||NM|0|LYM#|0.85|10\\S\\3/uL|1.00-3.00|0||0||0.85^10\\S\\3/uL|R L',
    'OBX||NM|0|HGB|12.9|g/dL|12.0-17.0|0||0||12.9^g/dL|',
    'OBX||NM|0|MCHC|33.9|g/dL|31.5-36.0|0||0||33.9^g/dL|',
    'OBX||NM|0|PLT|341|10\\S\\3/uL|150-410|0||0||341^10\\S\\3/uL|',
    'OBX||NM|0|IG%|0.0|%|0.0-0.6|0||0||0.0^%|',
    'OBX||NM|0|MLR|0.28||||||0||0.28^|',
    'OBX||ST|0|WBC Flag|Atypical lymphocytes?||||||'
  ].join('\r')
  const p = parseEdanH60(Buffer.from(frame))
  const out = evaluate({
    observations: p.observations.map((o) => ({
      code: o.code, numeric: o.numeric, unit: o.unit, refLow: o.refLow, refHigh: o.refHigh, flag: o.flag
    })),
    messages: p.messages
  })

  it('keeps the R flag together with H or L', () => {
    expect(p.observations.find((o) => o.code === 'NEU#')?.flag).toBe('R')
    expect(p.observations.find((o) => o.code === 'LYM#')?.flag).toBe('RL')
    expect(p.observations.map((o) => o.code)).toEqual(expect.arrayContaining(['IG%', 'MLR']))
  })

  it('asks for a smear on unreliable results and does not misread g/dL as critical', () => {
    const rules = out.alerts.map((a) => a.ruleId)
    expect(rules).toEqual(expect.arrayContaining(['suspect-results', 'analyser-message']))
    expect(rules).not.toContain('hgb-critical')
    expect(out.level).toBe('abnormal')
  })
})

describe('plausibility checks', () => {
  const run = (values: Record<string, number>) => {
    const out = evaluate({ observations: obsOf({ ...NORMAL, ...values }), messages: [] })
    return { rules: out.alerts.map((a) => a.ruleId), bad: out.alerts.find((a) => a.ruleId === 'implausible-value') }
  }

  it('is silent on a normal result', () => {
    expect(run({}).rules).not.toContain('implausible-value')
  })

  it('flags a negative NLR, as the H60 has sent', () => {
    const r = run({ NLR: -0.83 })
    expect(r.bad?.codes).toEqual(['NLR'])
    expect(r.bad?.message).toContain('negative')
  })

  it('does not raise the sepsis prompt on an NLR that disagrees with the counts', () => {
    // Neutrophils 4.05 / lymphocytes 2.04 is about 2, not 71.
    const r = run({ NLR: 71.23 })
    expect(r.bad?.codes).toEqual(['NLR'])
    expect(r.rules).not.toContain('nlr-high')
  })

  it('still raises the sepsis prompt when a high NLR matches the counts', () => {
    const r = run({ 'NEU#': 14, 'NEU%': 88, 'LYM#': 1.0, 'LYM%': 6.3, 'MON%': 3, 'EOS%': 2.2, WBC: 15.9, NLR: 14 })
    expect(r.rules).toContain('nlr-high')
    expect(r.rules).not.toContain('implausible-value')
  })

  it('flags a zero haemoglobin as a failed run, not a critical anaemia', () => {
    const r = run({ HGB: 0 })
    expect(r.bad?.codes).toContain('HGB')
    expect(r.rules).not.toContain('hgb-critical')
  })

  it('flags parts larger than the whole and a differential that does not add up', () => {
    expect(run({ 'NEU#': 92.91 }).bad?.message).toContain('more than the white cell count')
    expect(run({ P_LCC: 3280 }).bad?.codes).toContain('P_LCC')
    expect(run({ 'NEU%': 20 }).bad?.message).toContain('adds up to')
  })
})
