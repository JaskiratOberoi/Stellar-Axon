import type { AlertSeverity, Level } from '../../shared/types'
import { findParam, flagAbnormal, flagHigh, flagLow, flagSuspect, type Concept } from './catalog'

/**
 * Review rules, taken from Dr Pradeep Suri's CBC lectures ("CBC in triage of
 * acute febrile illness", "How to interpret a CBC", "Novel WBC parameters").
 *
 * Rules work on analyser-independent concepts in fixed units (counts in
 * 10^9/L, haemoglobin and MCHC in g/dL, haematocrit in %), so the same rule
 * serves any analyser whose parameters are mapped in the catalog. Every rule
 * produces a prompt for a human; none of them changes a result.
 *
 * Cut-offs for the research markers come from the lecturer's own lab on a
 * Mindray BC-6800 Plus. The lectures stress that each lab must establish its
 * own intervals, and the EDAN H60 equivalents (LIC for IMG, ALY for HFC) are a
 * different measurement, so those prompts say so.
 */

export interface RuleObs {
  code: string
  numeric: number | null
  unit: string
  refLow: number | null
  refHigh: number | null
  flag: string
}

export interface AlertDraft {
  ruleId: string
  severity: AlertSeverity
  title: string
  message: string
  action: string
  codes: string[]
}

export interface RuleInput {
  observations: RuleObs[]
  /** Free-text messages / suspect flags from the analyser. */
  messages: string[]
  /** Earlier result for the same patient (or an earlier run of the same sample). */
  previous?: { observations: RuleObs[]; at: string; sameSample: boolean }
}

export interface RuleOutput {
  level: Level
  alerts: AlertDraft[]
}

export interface Val {
  /** Value in the rule's fixed unit. */
  v: number
  code: string
  low: boolean
  high: boolean
  /** The reference range it was read against, in the unit the analyser sent. */
  lo: number | null
  hi: number | null
}

/** Convert a wire value to the fixed unit the rules use for that concept. */
export function canonical(concept: Concept, value: number, unit: string): number {
  const u = unit.toLowerCase().replace(/\s/g, '')
  switch (concept) {
    case 'HGB':
      // g/L on the H60; g/dL elsewhere. A haemoglobin above 30 can only be g/L.
      return u.includes('g/l') || value > 30 ? value / 10 : value
    case 'MCHC':
      return u.includes('g/l') || value > 100 ? value / 10 : value
    case 'HCT':
      return value <= 1 ? value * 100 : value
    case 'WBC': case 'ANC': case 'ALC': case 'MONO_ABS': case 'EOS_ABS': case 'BASO_ABS':
    case 'PLT': case 'NRBC_ABS': case 'IMMATURE_GRAN_ABS': case 'LARGE_IMMATURE_ABS': case 'REACTIVE_LYMPH_ABS': case 'PLCC':
      // 10^9/L equals 10^3/uL; a bare per-microlitre count is 1000x larger.
      return /^(\/|cells\/)?(ul|µl|μl|mm3|cumm)$/.test(u) ? value / 1000 : value
    default:
      return value
  }
}

function index(observations: RuleObs[]): Map<Concept, Val> {
  const map = new Map<Concept, Val>()
  for (const o of observations) {
    const def = findParam(o.code)
    if (!def?.concept || o.numeric === null) continue
    const lowLimit = o.refLow ?? def.low
    const highLimit = o.refHigh ?? def.high
    const flag = o.flag
    map.set(def.concept, {
      v: canonical(def.concept, o.numeric, o.unit || def.unit),
      code: o.code,
      low: flagLow(flag) || o.numeric < lowLimit,
      high: flagHigh(flag) || o.numeric > highLimit,
      lo: lowLimit ?? null, hi: highLimit ?? null
    })
  }
  return map
}

/** True when a reportable parameter is flagged or outside its reference range. */
export function isAbnormal(o: RuleObs): boolean {
  if (o.numeric === null) return false
  const def = findParam(o.code)
  if (flagAbnormal(o.flag)) return true
  const low = o.refLow ?? def?.low ?? null
  const high = o.refHigh ?? def?.high ?? null
  return (low !== null && o.numeric < low) || (high !== null && o.numeric > high)
}

/** Values no blood sample can produce, in the rules' fixed units. [min, max], inclusive. */
const POSSIBLE: Partial<Record<Concept, [number, number]>> = {
  WBC: [0, 1000], ANC: [0, 1000], ALC: [0, 1000], MONO_ABS: [0, 1000], EOS_ABS: [0, 1000], BASO_ABS: [0, 1000],
  NEU_PCT: [0, 100], LYM_PCT: [0, 100], MONO_PCT: [0, 100], EOS_PCT: [0, 100], BASO_PCT: [0, 100],
  IMMATURE_GRAN_PCT: [0, 100], LARGE_IMMATURE_PCT: [0, 100], REACTIVE_LYMPH_PCT: [0, 100],
  RBC: [0.1, 15], HGB: [0.5, 30], HCT: [1, 80], MCV: [30, 200], MCH: [5, 60], MCHC: [15, 45],
  RDW_CV: [1, 60], RDW_SD: [5, 200],
  PLT: [0, 5000], MPV: [2, 30], PCT: [0, 5], PLCR: [0, 100], PLCC: [0, 5000],
  // Per 100 white cells, so it can pass 100 when nucleated red cells outnumber white cells.
  NRBC_PCT: [0, 1000], NRBC_ABS: [0, 1000],
  NLR: [0, 500], PLR: [0, 20000], MLR: [0, 100]
}

/**
 * Find values that cannot be real or that contradict the rest of the result.
 * Each is removed from `cur` so no other rule acts on it; a ratio that
 * disagrees with its own counts is replaced by the recalculated figure.
 */
function plausibility(cur: Map<Concept, Val>): Array<{ code: string; why: string }> {
  const found: Array<{ code: string; why: string }> = []
  const drop = (c: Concept, why: string): void => {
    const v = cur.get(c)
    if (!v) return
    found.push({ code: v.code, why: `${v.code} ${fmt(v.v, 2)} ${why}` })
    cur.delete(c)
  }
  for (const [c, v] of [...cur]) {
    const lim = POSSIBLE[c]
    if (v.v < 0) drop(c, 'is negative')
    else if (lim && v.v < lim[0]) drop(c, 'is too low to be a real result (blank or failed run?)')
    else if (lim && v.v > lim[1]) drop(c, 'is beyond any possible value')
  }

  // Parts cannot exceed the whole.
  const wbc = cur.get('WBC'); const plt = cur.get('PLT')
  const parts: Concept[] = ['ANC', 'ALC', 'MONO_ABS', 'EOS_ABS', 'BASO_ABS']
  if (wbc) for (const c of parts) if ((cur.get(c)?.v ?? 0) > wbc.v * 1.05 + 0.05) drop(c, `is more than the white cell count (${fmt(wbc.v, 2)})`)
  const plcc = cur.get('PLCC')
  if (plt && plcc && plcc.v > plt.v * 1.05 + 1) drop('PLCC', `is more than the platelet count (${fmt(plt.v, 0)})`)

  // The five-part differential should add up to about 100%.
  const pcts: Concept[] = ['NEU_PCT', 'LYM_PCT', 'MONO_PCT', 'EOS_PCT', 'BASO_PCT']
  if (pcts.every((c) => cur.has(c))) {
    const sum = pcts.reduce((t, c) => t + cur.get(c)!.v, 0)
    if (Math.abs(sum - 100) > 5) {
      found.push({ code: cur.get('NEU_PCT')!.code, why: `The differential adds up to ${fmt(sum)}%, not 100%` })
      for (const c of pcts) cur.delete(c)
    }
  }

  // Ratios the analyser calculates must agree with the counts they come from.
  const alc = cur.get('ALC')
  const ratio = (c: Concept, top: Concept): void => {
    const r = cur.get(c); const t = cur.get(top)
    if (!r || !t || !alc || alc.v < 0.2) return
    const real = t.v / alc.v
    if (Math.abs(r.v - real) <= Math.max(0.3, real * 0.2)) return
    found.push({ code: r.code, why: `${r.code} ${fmt(r.v, 2)} does not match the counts it is calculated from (should be about ${fmt(real, 2)})` })
    cur.set(c, { ...r, v: real })
  }
  ratio('NLR', 'ANC'); ratio('PLR', 'PLT'); ratio('MLR', 'MONO_ABS')
  return found
}

/** Every parameter by concept, in the rules' fixed units, without the values that cannot be right. */
export function readings(observations: RuleObs[]): Map<Concept, Val> {
  const cur = index(observations)
  plausibility(cur)
  return cur
}

const fmt = (n: number, dp = 1): string => (Math.round(n * 10 ** dp) / 10 ** dp).toString()
/** 10^9/L -> cells per microlitre, with thousands separators. */
/** Absolute lymphocytes (10^9/L) above which an adult needs a lymphoproliferative disorder ruled out (the CLL threshold). */
export const LYMPHOCYTOSIS_ABOVE = 5
const perUl = (n: number): string => Math.round(n * 1000).toLocaleString('en-IN')

export function evaluate(input: RuleInput): RuleOutput {
  const cur = index(input.observations)
  const prev = input.previous ? index(input.previous.observations) : new Map<Concept, Val>()
  const alerts: AlertDraft[] = []
  const add = (
    ruleId: string, severity: AlertSeverity, title: string, message: string, action: string, concepts: Concept[]
  ): void => {
    const codes = concepts.map((c) => cur.get(c)?.code).filter((c): c is string => !!c)
    alerts.push({ ruleId, severity, title, message, action, codes })
  }
  const get = (c: Concept): Val | undefined => cur.get(c)

  // ---- Values that cannot be right --------------------------------------------
  const doubtful = plausibility(cur)
  if (doubtful.length > 0) {
    alerts.push({
      ruleId: 'implausible-value', severity: 'warning', title: 'Values that cannot be right',
      message: `${doubtful.map((d) => d.why).join('; ')}.`,
      action: 'Do not report these as they stand. Check the sample (clot, short draw, wrong tube) and rerun it. Axon has left these values out of its other checks.',
      codes: [...new Set(doubtful.map((d) => d.code))]
    })
  }

  const wbc = get('WBC'); const anc = get('ANC'); const alc = get('ALC'); const plt = get('PLT')
  const hgb = get('HGB'); const hct = get('HCT'); const mcv = get('MCV'); const mchc = get('MCHC')
  const rdw = get('RDW_CV'); const lymPct = get('LYM_PCT'); const eos = get('EOS_ABS')
  const imm = get('IMMATURE_GRAN_PCT'); const react = get('REACTIVE_LYMPH_PCT'); const lic = get('LARGE_IMMATURE_PCT')
  const nrbc = get('NRBC_PCT') ?? get('NRBC_ABS')
  const pPlt = prev.get('PLT'); const pHct = prev.get('HCT'); const pHgb = prev.get('HGB'); const pAnc = prev.get('ANC')
  const trend = input.previous && !input.previous.sameSample

  // ---- Critical red flags -------------------------------------------------
  if (anc && anc.v < 0.5) {
    add('anc-critical', 'critical', 'Severe neutropenia',
      `Absolute neutrophil count ${perUl(anc.v)}/µL (below 500).`,
      'Inform the clinician now. In a febrile patient this is febrile neutropenia and needs urgent empirical antibiotics without waiting for further tests, especially after chemotherapy or in the immunocompromised.',
      ['ANC'])
  } else if (anc && anc.v < 1.0) {
    const falling = trend && pAnc && anc.v < pAnc.v
    add('anc-low', falling ? 'critical' : 'warning', falling ? 'Neutrophils below 1,000 and falling' : 'Neutropenia',
      `Absolute neutrophil count ${perUl(anc.v)}/µL${falling ? ` (was ${perUl(pAnc.v)}/µL)` : ''}.`,
      falling
        ? 'Treat as for a count below 500: inform the clinician now.'
        : 'Check the trend. A count below 1,000 that is falling is handled like one below 500.',
      ['ANC'])
  }
  if (plt && plt.v < 20) {
    add('plt-critical', 'critical', 'Severe thrombocytopenia',
      `Platelets ${perUl(plt.v)}/µL (below 20,000).`,
      'Inform the clinician now: bleeding risk needs urgent monitoring. Seen in severe dengue, complicated malaria, leptospirosis and DIC with sepsis. Confirm the count on a smear before reporting.',
      ['PLT'])
  }
  if (wbc && wbc.v < 2.0) {
    add('wbc-critical-low', 'critical', 'Profound leukopenia',
      `Total leukocyte count ${perUl(wbc.v)}/µL (below 2,000).`,
      'Inform the clinician. Points to severe viral infection, marrow suppression or overwhelming sepsis. Check the neutrophil count and review a smear.',
      ['WBC'])
  }
  if (wbc && wbc.v > 25) {
    add('wbc-critical-high', 'critical', 'Extreme leukocytosis',
      `Total leukocyte count ${perUl(wbc.v)}/µL (above 25,000).`,
      'Inform the clinician. Signals severe bacterial infection, occult abscess or sepsis; review a smear to exclude a haematological malignancy.',
      ['WBC'])
  }
  if (hgb && hgb.v < 7) {
    add('hgb-critical', 'critical', 'Severe anaemia',
      `Haemoglobin ${fmt(hgb.v)} g/dL (below 7).`,
      'Inform the clinician. In an acute febrile patient with low platelets this suggests severe haemolysis, as in complicated falciparum malaria: request a smear or malaria rapid test.',
      ['HGB'])
  }
  if (trend) {
    const hctUp = hct && pHct && pHct.v > 0 && hct.v >= pHct.v * 1.2
    const hgbUp = hgb && pHgb && hgb.v - pHgb.v > 3
    if (hctUp || hgbUp) {
      const parts: string[] = []
      if (hctUp) parts.push(`haematocrit ${fmt(pHct.v)}% → ${fmt(hct.v)}% (up ${fmt(((hct.v - pHct.v) / pHct.v) * 100, 0)}%)`)
      if (hgbUp) parts.push(`haemoglobin ${fmt(pHgb.v)} → ${fmt(hgb.v)} g/dL`)
      add('haemoconcentration', 'critical', 'Haemoconcentration',
        `Compared with the previous result: ${parts.join('; ')}.`,
        'Inform the clinician. A haematocrit 20% or more above baseline, with falling platelets, indicates plasma leakage (dengue shock syndrome risk) and is an indication for admission and fluid management.',
        ['HCT', 'HGB'])
    }
  }

  // ---- Platelets ------------------------------------------------------------
  if (plt && (plt.v < 100 || plt.v > 1000)) {
    add('plt-smear', 'warning', 'Platelet count needs smear review',
      `Platelets ${perUl(plt.v)}/µL (${plt.v < 100 ? 'below 1 lakh' : 'above 10 lakh'}).`,
      'Review a peripheral smear before reporting (ISLH review criteria). Impedance counts are unreliable when platelets are being destroyed peripherally (dengue, ITP) and when large platelets or clumps are present.',
      ['PLT'])
  }
  if (trend && plt && pPlt && plt.v < 150 && plt.v < pPlt.v * 0.9) {
    const hctRising = hct && pHct && hct.v > pHct.v
    add('plt-falling', 'warning', 'Falling platelet count',
      `Platelets ${perUl(pPlt.v)} → ${perUl(plt.v)}/µL since the previous result${hctRising ? `, with haematocrit rising ${fmt(pHct.v)}% → ${fmt(hct.v)}%` : ''}.`,
      hctRising
        ? 'Falling platelets with a rising haematocrit point to dengue with plasma leakage. Confirm with NS1 / IgM and keep trending serial counts.'
        : 'A falling count matters more than a single value. Repeat the CBC and trend it.',
      ['PLT', 'HCT'])
  }

  // ---- White cells ----------------------------------------------------------
  if (nrbc && nrbc.high && nrbc.v > 0) {
    add('nrbc', 'warning', 'Nucleated red cells present',
      `Nucleated RBC ${fmt(nrbc.v, 2)} (${nrbc.code}).`,
      'Review a smear. In an adult this indicates stress erythropoiesis. Check whether the analyser has already corrected the leukocyte count for nucleated red cells.',
      ['NRBC_PCT', 'NRBC_ABS'])
  }
  if (imm && imm.high) {
    const neutrophilia = anc?.high
    add('left-shift', 'warning', 'Immature granulocyte marker raised',
      `${imm.code} ${fmt(imm.v)}%${neutrophilia ? ' with neutrophilia' : ''} — the analyser's equivalent of a shift to the left.`,
      'Review a smear and read with CRP: both raised suggests bacterial infection or sepsis (send cultures); marker raised with a low CRP suggests early infection or a non-infective cause (pregnancy, steroids, G-CSF, trauma, myeloproliferative disease) — repeat in 12–24 hours. A normal value never excludes bacterial infection.',
      ['IMMATURE_GRAN_PCT', 'ANC'])
  } else if (anc?.high && wbc?.high) {
    add('neutrophilia', 'info', 'Neutrophilia',
      `Neutrophils ${perUl(anc.v)}/µL with a raised leukocyte count.`,
      'Favours bacterial infection, but sensitivity and specificity are modest. Steroids, stress and splenectomy also raise the count.',
      ['ANC', 'WBC'])
  }
  if (lic && lic.high) {
    add('large-immature', 'warning', 'Large immature cells raised',
      `${lic.code} ${fmt(lic.v)}%.`,
      'Review a smear for immature or abnormal cells before reporting. Research-use parameter.',
      ['LARGE_IMMATURE_PCT'])
  }
  const nlr = get('NLR')?.v ?? (anc && alc && alc.v > 0 ? anc.v / alc.v : undefined)
  if (nlr !== undefined && nlr > 10) {
    add('nlr-high', 'warning', 'Neutrophil–lymphocyte ratio above 10',
      `NLR ${fmt(nlr)}.`,
      'In a patient with bacterial infection this may signal early sepsis: alert the clinician and advise procalcitonin and blood culture. Steroids, surgery and trauma also raise the ratio. Research-use parameter.',
      ['NLR', 'ANC', 'ALC'])
  }
  if (react && react.high) {
    const dengueLike = react.v > 5 && plt?.low && wbc && !wbc.high
    if (dengueLike) {
      add('reactive-dengue', 'warning', 'Atypical lymphocytes with low platelets',
        `${react.code} ${fmt(react.v)}% with platelets ${perUl(plt.v)}/µL.`,
        'Dengue prompt: send NS1 or IgM and repeat the CBC with haematocrit. Between day 5 and day 7 of fever both NS1 and IgM can be negative. The 5% cut-off was established for Mindray HFC, not for this analyser.',
        ['REACTIVE_LYMPH_PCT', 'PLT', 'WBC'])
    } else {
      add('reactive-lymph', 'info', 'Atypical lymphocytes flagged',
        `${react.code} ${fmt(react.v)}%.`,
        'Most often reactive lymphocytes of a viral illness (dengue, EBV, CMV), but the analyser cannot tell them from abnormal lymphoid cells (CLL, lymphoma, other lymphoproliferative disorders). Review the smear before calling them reactive. An older patient, a lymphocyte count above 5,000/µL, anaemia or low platelets, or a flag that persists on repeat make an abnormal population more likely: flow cytometry (immunophenotyping) is the next step.',
        ['REACTIVE_LYMPH_PCT'])
    }
    const pReact = prev.get('REACTIVE_LYMPH_PCT')
    if (trend && pReact && pReact.v > 0 && react.v >= pReact.v * 4) {
      add('reactive-jump', 'info', 'Atypical lymphocyte marker jumped four-fold',
        `${react.code} ${fmt(pReact.v)}% → ${fmt(react.v)}% since the previous result.`,
        'In dengue, a four-fold day-on-day jump in high-fluorescence cells is followed by platelet recovery within 48–72 hours (shown for Mindray HFC).',
        ['REACTIVE_LYMPH_PCT'])
    }
  }

  // ---- Patterns in fever ----------------------------------------------------
  if (wbc?.low && plt?.low && hgb?.low) {
    add('pancytopenia', 'warning', 'Pancytopenia',
      'Leukocytes, haemoglobin and platelets are all low.',
      'Review a smear. Consider marrow suppression, haemophagocytic syndrome, severe sepsis or leukaemia; dengue and malaria can also present this way.',
      ['WBC', 'HGB', 'PLT'])
  } else if (wbc?.low && plt?.low) {
    add('pattern-dengue', 'warning', 'Leukopenia with thrombocytopenia',
      'Low leukocytes and low platelets — the dengue pattern, particularly with a rising haematocrit.',
      'Suggest NS1 antigen or dengue IgM, and a repeat CBC with haematocrit.',
      ['WBC', 'PLT', 'HCT'])
  } else if (plt?.low && hgb?.low && wbc && !wbc.high) {
    add('pattern-malaria', 'warning', 'Thrombocytopenia with anaemia',
      'Low platelets and low haemoglobin with a normal or low leukocyte count — the malaria pattern.',
      'Suggest a peripheral smear or malaria rapid test. An automated count cannot exclude malaria.',
      ['PLT', 'HGB', 'WBC'])
  }
  if (wbc?.low && lymPct?.high && !plt?.low) {
    add('pattern-typhoid-viral', 'info', 'Leukopenia with relative lymphocytosis',
      'Low leukocytes with a raised lymphocyte percentage.',
      'Typhoid or a viral illness. CRP above 40 mg/L favours typhoid; below 20 favours a viral cause.',
      ['WBC', 'LYM_PCT'])
  }
  if (alc && alc.v > LYMPHOCYTOSIS_ABOVE) {
    add('lymphocytosis-marked', 'warning', 'Absolute lymphocytosis above 5,000/µL',
      `Lymphocytes ${perUl(alc.v)}/µL${react?.high ? ` with atypical lymphocytes flagged (${react.code} ${fmt(react.v)}%)` : ''}.`,
      `In an adult, review the smear to rule out a lymphoproliferative disorder such as CLL or lymphoma; if the cells look abnormal, or the count is still above 5,000/µL on repeat, flow cytometry (immunophenotyping) is the next step.${hgb?.low || plt?.low ? ' Anaemia or low platelets alongside make this more pressing.' : ''} Glandular fever (EBV) and pertussis also cause it, and young children normally run higher counts: the analyser does not send the patient's age.`,
      ['ALC', 'REACTIVE_LYMPH_PCT', 'HGB', 'PLT'])
  }
  if (alc?.low) {
    add('lymphopenia', 'info', 'Lymphopenia',
      `Lymphocytes ${perUl(alc.v)}/µL.`,
      'Common in severe viral illness and sepsis.',
      ['ALC'])
  }
  if (eos?.high) {
    add('eosinophilia', 'info', 'Eosinophilia',
      `Eosinophils ${perUl(eos.v)}/µL.`,
      'Consider parasitic infection or a drug reaction.',
      ['EOS_ABS'])
  }

  // ---- Red cell indices -----------------------------------------------------
  if (mcv && mcv.v < 80) {
    if (mchc?.low) {
      add('microcytic-hypochromic', 'info', 'Microcytic hypochromic picture',
        `MCV ${fmt(mcv.v)} fL with a low MCHC${rdw?.high ? ` and RDW ${fmt(rdw.v)}%` : ''}.`,
        'Pattern of iron deficiency. Iron studies confirm it.',
        ['MCV', 'MCHC', 'RDW_CV'])
    } else if (rdw && !rdw.high) {
      add('microcytic-only', 'info', 'Microcytosis without hypochromia',
        `MCV ${fmt(mcv.v)} fL with a normal MCHC and a normal RDW.`,
        'Pattern of thalassaemia trait rather than iron deficiency; consider haemoglobin electrophoresis / HPLC. Co-existing iron deficiency can mask it.',
        ['MCV', 'MCHC', 'RDW_CV'])
    }
  }
  if (mcv && mcv.v > 100) {
    add('macrocytosis', 'info', 'Macrocytosis',
      `MCV ${fmt(mcv.v)} fL.`,
      'Review a smear; consider megaloblastic anaemia.',
      ['MCV'])
  }
  if (mchc && mchc.v > 36) {
    add('hyperchromia', 'warning', 'Raised MCHC',
      `MCHC ${fmt(mchc.v)} g/dL.`,
      'Review a smear for spherocytes (hereditary spherocytosis presents as hyperchromia). Also check the sample for lipaemia, haemolysis or cold agglutinins, which falsely raise the MCHC.',
      ['MCHC'])
  }
  if (rdw && rdw.v > 20) {
    add('anisocytosis', 'info', 'Marked anisocytosis',
      `RDW ${fmt(rdw.v)}%.`,
      'Review a smear; a dimorphic red cell population is possible.',
      ['RDW_CV'])
  }

  // ---- Analyser's own doubts -------------------------------------------------
  const suspect = input.observations.filter((o) => flagSuspect(o.flag)).map((o) => o.code)
  if (suspect.length > 0) {
    alerts.push({
      ruleId: 'suspect-results', severity: 'warning', title: 'Analyser marked results as unreliable',
      message: `Flagged R on the analyser: ${suspect.join(', ')}.`,
      action: 'The analyser could not separate these populations cleanly. Review a smear and confirm with a manual differential before reporting them.',
      codes: suspect
    })
  }

  // ---- Analyser's own messages ----------------------------------------------
  if (input.messages.length > 0) {
    add('analyser-message', 'warning', 'Analyser message',
      input.messages.join(' · '),
      'The analyser has raised its own flag. Review a smear before reporting, and always when the flag concerns platelets (clumps, giant platelets, abnormal distribution).',
      [])
  }

  const order: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 }
  alerts.sort((a, b) => order[a.severity] - order[b.severity])

  const reportableAbnormal = input.observations.some((o) => !findParam(o.code)?.researchOnly && isAbnormal(o))
  const level: Level = alerts.some((a) => a.severity === 'critical')
    ? 'critical'
    : alerts.some((a) => a.severity === 'warning') || reportableAbnormal
      ? 'abnormal'
      : 'normal'
  return { level, alerts }
}
