import type { Reading, ReadingBand, ReadingIndex, ReadingMentzer, ReadingSection } from '../../shared/types'
import type { Concept } from './catalog'
import { LYMPHOCYTOSIS_ABOVE, readings, type RuleObs, type Val } from './rules'

/**
 * The reading of a blood count as patterns, following Stellar Infinity's
 * "Reading this CBC – Advanced" (web/src/lib/cbcPattern.ts and
 * cbcAdvancedPattern.ts) so the lab sees the same interpretation at the
 * analyser that later prints on the report.
 *
 * Three stories, each read in turn: RED cells (haemoglobin against MCV, then
 * RDW, MCH/MCHC, the Mentzer index and nucleated red cells), WHITE cells (total
 * count against the differential, then the absolute counts, the analyser's
 * cell markers and the NLR) and PLATELETS (the count, then platelet size).
 * Then the three together, and the tests that usually settle the question.
 *
 * A measured parameter is read against the reference range sent with it (or the
 * catalog's when the analyser sends none), so the reading never disagrees with
 * the H and L flags beside the numbers. The NLR steps and the Mentzer cut-off
 * are published figures, constants here. Values the plausibility checks reject
 * are not read. Nothing here changes a result or is sent downstream.
 *
 * Not carried over from Infinity: reticulocytes, reticulocyte haemoglobin,
 * high-fluorescence cells and the immature platelet fraction, which the EDAN
 * H60 does not measure; and the patient's age, which it does not send, so the
 * adult NLR steps are always shown.
 */

type Lvl = 'low' | 'normal' | 'high'
type Text = { title: string; meaning: string; ok: boolean }

const NLR_BANDS: ReadingBand[] = [
  { from: 0, to: 0.9, label: 'Low', meaning: 'lymphocytes relatively predominant' },
  { from: 0.9, to: 4.5, label: 'Usual', meaning: 'the range seen in healthy adults' },
  { from: 4.5, to: 6, label: 'Mildly raised', meaning: 'stress, smoking, steroids, mild inflammation' },
  { from: 6, to: 10, label: 'Raised', meaning: 'significant inflammation or infection' },
  { from: 10, to: null, label: 'Markedly raised', meaning: 'severe infection or sepsis, major stress' }
]
/**
 * The NLR steps for one result: the "usual" step is the reference range sent on the NLR row when
 * there is one, so the step a result sits on and its H or L flag cannot disagree. A range that
 * reaches the "raised" step is not an NLR range and is ignored.
 */
function nlrBandsFor(v?: Val): ReadingBand[] {
  if (!v || v.lo == null || v.hi == null || v.lo <= 0 || v.hi <= v.lo || v.hi >= NLR_BANDS[2].to!) return NLR_BANDS
  return [{ ...NLR_BANDS[0], to: v.lo }, { ...NLR_BANDS[1], from: v.lo, to: v.hi }, { ...NLR_BANDS[2], from: v.hi }, NLR_BANDS[3], NLR_BANDS[4]]
}
/** Mentzer index (MCV ÷ RBC in millions): below 13 leans to thalassaemia trait, above to iron deficiency. */
const MENTZER_CUT = 13

const RED: Record<Lvl, Record<Lvl, Text>> = {
  normal: {
    low: { title: 'Microcytosis without anaemia', ok: false, meaning: 'Haemoglobin is within the reference interval but the red cells are smaller than usual. This is often thalassaemia trait or early iron deficiency; a haemoglobin HPLC and iron studies tell the two apart.' },
    normal: { title: 'Normal red-cell profile', ok: true, meaning: 'Haemoglobin and red-cell size are both within their reference intervals.' },
    high: { title: 'Macrocytosis without anaemia', ok: false, meaning: 'Haemoglobin is within the reference interval but the red cells are larger than usual. Seen with vitamin B12 or folate deficiency, alcohol use, liver disease, an underactive thyroid and some medicines.' }
  },
  low: {
    low: { title: 'Microcytic anaemia', ok: false, meaning: 'Haemoglobin is below the reference interval with small red cells. This pattern is most often iron deficiency, although thalassaemia trait and anaemia of chronic disease can also produce microcytosis.' },
    normal: { title: 'Normocytic anaemia', ok: false, meaning: 'Haemoglobin is below the reference interval with red cells of normal size. Seen with recent blood loss, chronic disease, kidney disease and early iron deficiency, among other causes.' },
    high: { title: 'Macrocytic anaemia', ok: false, meaning: 'Haemoglobin is below the reference interval with large red cells. Commonly vitamin B12 or folate deficiency, and also liver disease, an underactive thyroid, alcohol use and some medicines.' }
  },
  high: {
    low: { title: 'Raised haemoglobin with small cells', ok: false, meaning: 'Haemoglobin is above the reference interval while the red cells are small: a combination that can point to thalassaemia trait with a raised cell count, or to dehydration on top of small cells. Worth repeating and reviewing.' },
    normal: { title: 'Raised haemoglobin (erythrocytosis)', ok: false, meaning: 'Haemoglobin is above the reference interval. Commonly dehydration, smoking, lung or heart conditions or living at altitude; a persistently raised level needs review.' },
    high: { title: 'Raised haemoglobin with large cells', ok: false, meaning: 'Haemoglobin is above the reference interval and the red cells are large: seen with dehydration alongside B12 or folate deficiency, alcohol use or liver disease. Worth repeating and reviewing.' }
  }
}

type Lead = 'neutrophils' | 'balanced' | 'lymphocytes'
const WHITE: Record<Lvl, Record<Lead, Text>> = {
  high: {
    neutrophils: { title: 'Neutrophil-predominant leukocytosis', ok: false, meaning: 'Total white-cell count is raised with neutrophils predominating. Seen with bacterial infection, inflammation, physiological stress and after steroids. Clinical correlation is required.' },
    balanced: { title: 'Mixed leukocytosis', ok: false, meaning: 'Total white-cell count is raised with a balanced differential. Seen with infection, inflammation, physiological stress, smoking and some medicines.' },
    lymphocytes: { title: 'Lymphocytosis', ok: false, meaning: 'Total white-cell count is raised with lymphocytes predominating. Most often a viral infection; a lymphocytosis that persists on repeat testing needs review.' }
  },
  normal: {
    neutrophils: { title: 'Relative neutrophilia', ok: false, meaning: 'Total white-cell count is within range but neutrophils form a larger share than usual. Often physiological stress, smoking, early infection or steroids; of limited significance on its own.' },
    balanced: { title: 'Normal white-cell profile', ok: true, meaning: 'Total white-cell count and the differential are within their reference intervals.' },
    lymphocytes: { title: 'Relative lymphocytosis', ok: false, meaning: 'Total white-cell count is within range but lymphocytes form a larger share than usual. Often follows a viral illness; of limited significance on its own.' }
  },
  low: {
    neutrophils: { title: 'Leukopenia with lymphopenia', ok: false, meaning: 'Total white-cell count is below the reference interval and the shortfall is mainly in lymphocytes. Seen with viral infections, steroids, physiological stress and some immune conditions.' },
    balanced: { title: 'Leukopenia', ok: false, meaning: 'Total white-cell count is below the reference interval. Seen with viral infections, some medicines, vitamin B12 or folate deficiency and bone-marrow conditions.' },
    lymphocytes: { title: 'Leukopenia with neutropenia', ok: false, meaning: 'Total white-cell count is below the reference interval and the shortfall is mainly in neutrophils. Seen with viral infections, some medicines and bone-marrow conditions; a low neutrophil count lowers resistance to bacterial infection.' }
  }
}

const PLATELET: Record<Lvl, Text> = {
  normal: { title: 'Platelet count within range', ok: true, meaning: 'The platelet count is within the expected range.' },
  low: { title: 'Low platelet count (thrombocytopenia)', ok: false, meaning: 'The platelet count is below the reference interval. Seen with viral infections such as dengue, some medicines, immune causes, liver disease and bone-marrow conditions.' },
  high: { title: 'Raised platelet count (thrombocytosis)', ok: false, meaning: 'The platelet count is above the reference interval. Most often reactive: to infection, inflammation, iron deficiency or recent surgery. A persistently raised count needs review.' }
}

/** The order suggested tests are listed in: the commonest first. */
const FOLLOW_ORDER = [
  'Peripheral smear', 'Iron studies (ferritin)', 'Haemoglobin HPLC', 'Vitamin B12 and folate', 'Reticulocyte count',
  'CRP / procalcitonin', 'Blood culture (if fever)', 'Dengue NS1 / IgM (if fever)', 'Malaria antigen / smear (if fever)',
  'Flow cytometry (if the cells look abnormal)'
]

const lvl = (v?: Val): Lvl => (v?.low ? 'low' : v?.high ? 'high' : 'normal')
const high = (v?: Val): boolean => !!v?.high
const low = (v?: Val): boolean => !!v?.low
const fx = (n: number, dp: number): string => n.toFixed(dp)
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)
const list = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const IDX = { low: 0, normal: 1, high: 2 } as const

export function interpret(observations: RuleObs[]): Reading | null {
  const cur = readings(observations)
  const get = (c: Concept): Val | undefined => cur.get(c)
  const hb = get('HGB'); const mcv = get('MCV'); const wbc = get('WBC'); const plt = get('PLT')
  // A cell lit by guesswork is worse than none: without the four core values there is no reading.
  if (!hb || !mcv || !wbc || !plt) return null

  const rbc = get('RBC'); const hct = get('HCT'); const mch = get('MCH'); const mchc = get('MCHC')
  const rdwCv = get('RDW_CV'); const rdwSd = get('RDW_SD')
  const neutPct = get('NEU_PCT'); const lymPct = get('LYM_PCT')
  const anc = get('ANC') ?? (neutPct ? { ...neutPct, v: (wbc.v * neutPct.v) / 100 } : undefined)
  const alc = get('ALC') ?? (lymPct ? { ...lymPct, v: (wbc.v * lymPct.v) / 100 } : undefined)
  const amc = get('MONO_ABS'); const aec = get('EOS_ABS'); const abc = get('BASO_ABS')
  const ig = get('IMMATURE_GRAN_PCT'); const aly = get('REACTIVE_LYMPH_PCT'); const lic = get('LARGE_IMMATURE_PCT')
  const nrbc = get('NRBC_PCT') ?? get('NRBC_ABS')
  const mpv = get('MPV'); const pdw = get('PDW'); const pct = get('PCT'); const plcr = get('PLCR')
  const codes = (...vs: Array<Val | undefined>): string[] => [...new Set(vs.filter((v): v is Val => !!v).map((v) => v.code))]

  const follow = new Set<string>()
  const hbL = lvl(hb); const mcvL = lvl(mcv); const wbcL = lvl(wbc); const pltL = lvl(plt)
  const anaemic = hbL === 'low'; const microcytic = mcvL === 'low'

  /* ---- calculated indices ---------------------------------------------------- */
  const indices: ReadingIndex[] = []
  const sent = (c: Concept): number | null => { const v = get(c); return v && v.v > 0 ? v.v : null }
  const nlrSent = sent('NLR')
  const nlr = nlrSent ?? (anc && alc && alc.v > 0 && anc.v > 0 ? anc.v / alc.v : null)
  let nlrBand: number | null = null
  const bands = nlrBandsFor(get('NLR'))
  if (nlr != null) {
    // The top of the "usual" step belongs to it, as the top of a reference range does.
    nlrBand = bands.findIndex((b, i) => nlr >= b.from && (b.to == null || (i === 1 ? nlr <= b.to : nlr < b.to)))
    const b = bands[nlrBand]
    indices.push({
      key: 'nlr', label: 'NLR', formula: 'neutrophils ÷ lymphocytes', text: fx(nlr, 2),
      source: nlrSent != null ? 'analyser' : 'calculated', reading: `${b.label}: ${b.meaning}.`, flag: nlrBand >= 3
    })
  }
  const TREND = 'An inflammation index under study, with no agreed limits. Shown for trend.'
  const plrSent = sent('PLR')
  const plr = plrSent ?? (alc && alc.v > 0 && plt.v > 0 ? plt.v / alc.v : null)
  if (plr != null) indices.push({ key: 'plr', label: 'PLR', formula: 'platelets ÷ lymphocytes', text: fx(plr, 1), source: plrSent != null ? 'analyser' : 'calculated', reading: TREND, flag: false })
  const mlrSent = sent('MLR')
  const mlr = mlrSent ?? (alc && amc && alc.v > 0 && amc.v > 0 ? amc.v / alc.v : null)
  if (mlr != null) indices.push({ key: 'mlr', label: 'MLR', formula: 'monocytes ÷ lymphocytes', text: fx(mlr, 2), source: mlrSent != null ? 'analyser' : 'calculated', reading: TREND, flag: false })
  const mentzer = rbc && rbc.v > 0 ? mcv.v / rbc.v : null

  /* ---- red cells --------------------------------------------------------------- */
  const redPoints: string[] = []
  const rdwHigh = high(rdwCv) || high(rdwSd)
  const rdwSeen = !!(rdwCv || rdwSd)
  const rdwWhich = list([high(rdwCv) ? 'RDW-CV' : '', high(rdwSd) ? 'RDW-SD' : ''].filter(Boolean))
  let redLean = ''
  if (microcytic) {
    const trait = mentzer != null && mentzer < MENTZER_CUT
    const iron = mentzer != null && mentzer >= MENTZER_CUT
    if (trait && rdwSeen && !rdwHigh) {
      redPoints.push(`Small cells of even size${high(rbc) ? ' in raised numbers' : ''} (Mentzer index ${fx(mentzer!, 1)}, RDW within range): the indices lean towards thalassaemia trait rather than iron deficiency.`)
      redLean = 'indices lean towards thalassaemia trait'
    } else if (iron && rdwHigh) {
      redPoints.push(`Small cells of uneven size (Mentzer index ${fx(mentzer!, 1)}, raised ${rdwWhich}): the indices lean towards iron deficiency rather than thalassaemia trait.`)
      redLean = 'indices lean towards iron deficiency'
    } else if (mentzer != null) {
      redPoints.push(`Mentzer index ${fx(mentzer, 1)} (${trait ? 'below' : 'above'} ${MENTZER_CUT}) with ${rdwSeen ? (rdwHigh ? `raised ${rdwWhich}` : 'RDW within range') : 'no RDW to read'}: the indices do not separate iron deficiency from thalassaemia trait, and the two can coexist.`)
    } else if (rdwSeen) {
      redPoints.push(rdwHigh
        ? `The small cells vary in size (raised ${rdwWhich}), which is more usual in iron deficiency than in thalassaemia trait.`
        : 'The small cells are even in size (RDW within range), which is more usual in thalassaemia trait or chronic disease than in iron deficiency.')
    }
    follow.add('Iron studies (ferritin)'); follow.add('Haemoglobin HPLC')
  } else if (mcvL === 'high') {
    if (rdwSeen) {
      redPoints.push(rdwHigh
        ? `The large cells vary in size (raised ${rdwWhich}), the usual picture in vitamin B12 or folate deficiency.`
        : 'The large cells are even in size (RDW within range), more usual with alcohol, liver disease, an underactive thyroid or medicines than with B12 or folate deficiency.')
    }
    follow.add('Vitamin B12 and folate')
  } else if (rdwHigh) {
    redPoints.push(`Average cell size is normal but the cells vary more than usual (raised ${rdwWhich}). This is seen early in iron, B12 or folate deficiency, and when two populations of cells are present (a mixed deficiency, recent treatment or transfusion).`)
    follow.add('Iron studies (ferritin)'); follow.add('Vitamin B12 and folate'); follow.add('Peripheral smear')
  }
  if (high(mchc)) {
    redPoints.push('MCHC is above its range, which is uncommon: it is seen with spherocytes and with sample effects (cold agglutinins, lipaemia, haemolysis). A repeat and a smear are worthwhile.')
    follow.add('Peripheral smear')
  } else if (low(mchc) || low(mch)) {
    redPoints.push(`The cells carry less haemoglobin than usual (low ${list([low(mch) ? 'MCH' : '', low(mchc) ? 'MCHC' : ''].filter(Boolean))}), i.e. hypochromia.`)
  }
  const nrbcPresent = !!nrbc && nrbc.high && nrbc.v > 0
  if (nrbcPresent) {
    redPoints.push(`Nucleated red cells are present (${nrbc!.code} ${fx(nrbc!.v, 2)}). In an adult they are not normally in the blood: they appear when the marrow is under strong demand (severe anaemia, haemolysis, hypoxia) or is disturbed. A smear review is advised.`)
    follow.add('Peripheral smear'); follow.add('Reticulocyte count')
  }
  if (anaemic && mcvL === 'normal') follow.add('Reticulocyte count')
  if (anaemic) follow.add('Iron studies (ferritin)')

  let mentzerOut: ReadingMentzer | null = null
  if (mentzer != null && rbc) {
    const side = mentzer < MENTZER_CUT ? 'below' : 'above'
    const lean = !microcytic || !redLean ? null : side === 'below' ? 'trait' : 'iron'
    mentzerOut = {
      value: mentzer, text: fx(mentzer, 1), cut: MENTZER_CUT, mcv: fx(mcv.v, 1), rbc: fx(rbc.v, 2), applied: microcytic, side, lean,
      headline: !microcytic ? 'Not applied: the red cells are not small'
        : lean === 'trait' ? 'Leans towards thalassaemia trait'
          : lean === 'iron' ? 'Leans towards iron deficiency' : 'Not decisive on its own',
      reading: !microcytic
        ? `It tells thalassaemia trait from iron deficiency only when the MCV is low.${side === 'below' ? ' With a raised red-cell count, thalassaemia trait can still be considered (haemoglobin HPLC).' : ''}`
        : lean === 'trait' ? `The index is below ${MENTZER_CUT} and the cells are even in size (RDW within range). A screening guide: iron studies and haemoglobin HPLC tell the two apart.`
          : lean === 'iron' ? `The index is above ${MENTZER_CUT} and the cells vary in size (raised RDW). A screening guide: iron studies and haemoglobin HPLC tell the two apart.`
            : `The index is ${side} ${MENTZER_CUT}, but the RDW does not agree with it; iron deficiency and thalassaemia trait can coexist.`
    }
    indices.push({ key: 'mentzer', label: 'Mentzer index', formula: 'MCV ÷ RBC count', text: fx(mentzer, 1), source: 'calculated', reading: `${mentzerOut.headline}.`, flag: !!lean })
  }

  /* ---- white cells ------------------------------------------------------------- */
  // Which kind predominates: the share above its range, and when both are, the one further above it.
  const over = (a?: Val): number => (!a?.high ? 0 : a.lo != null && a.hi != null && a.hi > a.lo ? Math.max(0.001, (a.v - a.hi) / (a.hi - a.lo)) : 0.001)
  const nShare = neutPct ?? get('ANC'); const lShare = lymPct ?? get('ALC')
  let lead: Lead = 'balanced'
  if (high(nShare) || high(lShare)) lead = over(nShare) >= over(lShare) ? 'neutrophils' : 'lymphocytes'
  else if (wbcL === 'low') {
    // With a low total, the share that fell names the pattern.
    if (low(lShare) && !low(nShare)) lead = 'neutrophils'
    else if (low(nShare) && !low(lShare)) lead = 'lymphocytes'
  }
  const whiteBase = WHITE[wbcL][lead]
  const whitePoints: string[] = []
  const band = nlrBand != null ? bands[nlrBand] : null
  if (anc && anc.v < 1.5) {
    const grade = anc.v < 0.5 ? 'severe' : anc.v < 1.0 ? 'moderate' : 'mild'
    whitePoints.push(`Absolute neutrophil count ${fx(anc.v, 2)} ×10⁹/L: ${grade} neutropenia${
      anc.v < 0.5 ? '. With fever this is febrile neutropenia and needs urgent medical attention'
        : anc.v < 1.0 ? '. It lowers resistance to bacterial infection; with fever, or if the count is falling, it needs prompt medical attention'
          : '. It is common with viral illness, enteric (typhoid) fever and some medicines'}.`)
  }
  if (high(ig)) {
    whitePoints.push(`Immature granulocytes are raised (${fx(ig!.v, 1)}%): a "shift to the left", the marrow releasing young neutrophils. Read with CRP: both raised favours bacterial infection or sepsis; with a normal CRP it suggests early infection or a non-infective cause (pregnancy, steroids, injury, a marrow disorder) and a repeat in 12 to 24 hours helps.`)
    follow.add('CRP / procalcitonin')
  }
  if (nlr != null && band && nlrBand! >= 2) {
    whitePoints.push(nlrBand! >= 4
      ? `NLR ${fx(nlr, 2)} is markedly raised (10 or more). This level is seen with severe bacterial infection and sepsis, and after steroids, surgery or trauma; it should be read urgently with the clinical state and CRP or procalcitonin.`
      : `NLR ${fx(nlr, 2)} is ${lower(band.label)}: ${band.meaning}.${nlrBand! >= 3 ? ' Read with CRP: both raised favours bacterial infection; with a normal CRP a stress response or early illness is more likely.' : ''}`)
    if (nlrBand! >= 3) follow.add('CRP / procalcitonin')
  } else if (nlr != null && nlrBand === 0 && anc && anc.v >= 1.5) {
    whitePoints.push(alc && alc.v > LYMPHOCYTOSIS_ABOVE
      ? `NLR ${fx(nlr, 2)} is low because lymphocytes are markedly raised (read below).`
      : high(aly)
        ? `NLR ${fx(nlr, 2)} is low: lymphocytes relatively predominate. With atypical lymphocytes flagged, read it with the note on them below.`
        : `NLR ${fx(nlr, 2)} is low: lymphocytes relatively predominate, as during or after a viral illness.`)
  }
  if (high(aly)) {
    whitePoints.push(`Atypical lymphocytes are flagged (${fx(aly!.v, 1)}%). Most often these are reactive cells of a viral illness such as dengue, glandular fever (EBV) or cytomegalovirus, but the analyser cannot tell them from abnormal lymphoid cells (CLL, lymphoma, other lymphoproliferative disorders). A smear review decides; if the cells look abnormal, flow cytometry (immunophenotyping) is the next step.`)
    follow.add('Peripheral smear')
  }
  if (high(lic)) {
    whitePoints.push(`Large immature cells are flagged (${fx(lic!.v, 1)}%): these are usually reactive cells but can include blasts, and only a peripheral smear review identifies them.`)
    follow.add('Peripheral smear')
  }
  if (alc && alc.v < 1.0 && wbcL !== 'low') {
    whitePoints.push(`Absolute lymphocyte count ${fx(alc.v, 2)} ×10⁹/L is low (lymphopenia): seen with physiological stress and steroids, and common in the more severe viral illnesses and in sepsis.`)
  }
  if (aec && aec.v > 0.5) {
    whitePoints.push(`Absolute eosinophil count ${fx(aec.v, 2)} ×10⁹/L: ${aec.v >= 1.5 ? 'marked' : 'mild'} eosinophilia, as with allergy, asthma, parasitic infection or a drug reaction${aec.v >= 1.5 ? '; a persistent count at this level needs review' : ''}.`)
  }
  if (high(amc)) whitePoints.push('Monocytes are raised: seen in the recovery phase of an infection, in chronic infection and in inflammatory conditions.')
  if (high(abc)) whitePoints.push('Basophils are raised, which is uncommon: allergy is the usual cause, and a persistent rise needs review.')

  // Every line of the differential is on the screen, so a flagged one is named rather than contradicted.
  const lines: Array<[string, Val | undefined]> = [
    ['neutrophils', get('ANC') ?? neutPct], ['lymphocytes', get('ALC') ?? lymPct], ['monocytes', amc ?? get('MONO_PCT')],
    ['eosinophils', aec ?? get('EOS_PCT')], ['basophils', abc ?? get('BASO_PCT')]
  ]
  const diffOff = list([
    ...lines.filter(([, a]) => low(a)).map(([n]) => `${n} are low`),
    ...lines.filter(([, a]) => high(a)).map(([n]) => `${n} are raised`)
  ])
  const whiteRead: Text = whiteBase.ok && diffOff
    ? { title: 'Normal total count, with changes in the differential', meaning: `Total white-cell count is within its reference interval. Within it, ${diffOff}.`, ok: false }
    : lead === 'lymphocytes' && wbcL !== 'low' && (high(aly) || (alc != null && alc.v > LYMPHOCYTOSIS_ABOVE))
      // Atypical cells or a count above the CLL threshold: the "usually viral" line would prejudge the cause.
      ? { ...whiteBase, meaning: `${whiteBase.meaning.split('. ')[0]}. ${high(aly) ? 'With atypical lymphocytes flagged, a viral cause is not assumed: read the note on them below.' : `With lymphocytes above ${LYMPHOCYTOSIS_ABOVE} ×10⁹/L, a viral cause is not assumed: read the three cell lines together below.`}` }
      : whiteBase

  /* ---- platelets --------------------------------------------------------------- */
  const plateletPoints: string[] = []
  const big = high(mpv) || high(plcr)
  const bigWhich = list([high(mpv) ? 'MPV' : '', high(plcr) ? 'P-LCR' : ''].filter(Boolean))
  const sizeSeen = !!(mpv || plcr)
  if (pltL === 'low' && sizeSeen) {
    plateletPoints.push(big
      ? `The platelets are few but large (raised ${bigWhich}): the marrow appears to be releasing young platelets, which favours loss or destruction in the circulation (dengue and other viral fevers, immune thrombocytopenia, consumption) over reduced production.`
      : 'Platelet size is not raised, so reduced production (marrow suppression, some medicines, B12 or folate deficiency) is a consideration alongside the other causes.')
  } else if (pltL === 'high' && sizeSeen && !big) {
    plateletPoints.push('Platelet size is not raised, the usual finding when a high count is reactive (infection, inflammation, iron deficiency).')
  } else if (pltL === 'normal' && big) {
    plateletPoints.push(`The count is normal with larger platelets than usual (raised ${bigWhich}): seen with increased platelet turnover, and as a harmless inherited trait in some families.`)
  } else if (low(mpv)) {
    plateletPoints.push('Mean platelet volume is low: smaller platelets, seen with reduced marrow production and in some inflammatory states.')
  }
  if (high(pdw)) plateletPoints.push('Platelet size varies more than usual (raised PDW), as when young and old platelets circulate together.')
  if (pct && lvl(pct) !== 'normal' && pltL === 'normal') {
    plateletPoints.push(`Plateletcrit, the share of the blood that is platelets, is ${high(pct) ? 'raised' : 'low'} although the count is within range.`)
  }
  if (pltL === 'low') {
    plateletPoints.push('In a patient with fever, a low platelet count is a key clue to dengue, malaria, leptospirosis, scrub typhus and sepsis; a falling count on repeat testing matters more than a single value.')
    follow.add('Dengue NS1 / IgM (if fever)'); follow.add('Malaria antigen / smear (if fever)')
  }
  if (plt.v < 100 || plt.v > 1000) {
    plateletPoints.push('At this level the count is confirmed on a peripheral smear: clumped or giant platelets and red-cell fragments can mislead an analyser.')
  }
  if (pltL !== 'normal') follow.add('Peripheral smear')

  /* ---- the three together ------------------------------------------------------ */
  const together: Reading['together'] = []
  const tlcLow = wbcL === 'low'; const pltLow = pltL === 'low'
  const neutrophilia = high(get('ANC')) || (wbcL === 'high' && lead === 'neutrophils')
  if (anaemic && tlcLow && pltLow) {
    together.push({ title: 'All three cell lines are low (pancytopenia)', meaning: 'Haemoglobin, white cells and platelets are all below their ranges. Causes include vitamin B12 or folate deficiency, severe infection, an enlarged spleen, some medicines and bone-marrow conditions. This combination needs clinical review and a peripheral smear.' })
    follow.add('Peripheral smear'); follow.add('Vitamin B12 and folate'); follow.add('Reticulocyte count')
  } else if (tlcLow && pltLow) {
    together.push({
      title: 'Low white cells with low platelets',
      meaning: `A combination common in viral fevers, dengue in particular; malaria and enteric fever can look the same. In a patient with fever, dengue NS1 antigen or IgM, a malaria test and repeat counts with the haematocrit are the usual next step.${
        nlrBand === 0 ? ' The NLR is low as well, which fits a viral rather than a bacterial picture.' : ''}${
        high(hct) ? ' The haematocrit is also raised here, which in dengue can signal plasma leakage and needs prompt clinical attention.' : ''}`
    })
    follow.add('Dengue NS1 / IgM (if fever)'); follow.add('Malaria antigen / smear (if fever)')
  } else if (anaemic && pltLow) {
    together.push({ title: 'Anaemia with low platelets', meaning: 'In a patient with fever, malaria should be excluded by smear or rapid test. Without fever, the combination is seen with B12 or folate deficiency, an enlarged spleen, liver disease and marrow conditions.' })
    follow.add('Malaria antigen / smear (if fever)'); follow.add('Peripheral smear')
  } else if (tlcLow && lead === 'lymphocytes') {
    together.push({ title: 'Low white cells with relative lymphocytosis', meaning: 'With the red cells and platelets preserved, this is the usual picture of a viral illness; in a patient with continuing fever, enteric (typhoid) fever gives the same picture and a blood culture settles it.' })
    follow.add('Blood culture (if fever)')
  }
  if (pltLow && high(hct) && !tlcLow) {
    together.push({ title: 'Low platelets with a raised haematocrit', meaning: 'In a patient with fever, a haematocrit that rises as the platelets fall suggests plasma leakage in dengue and needs prompt clinical attention; serial counts show the trend. Dehydration raises the haematocrit too.' })
    follow.add('Dengue NS1 / IgM (if fever)')
  }
  const nlrUp = nlrBand != null && nlrBand >= 3
  if (neutrophilia && (high(ig) || nlrUp)) {
    together.push({
      title: `Neutrophilia with ${list([high(ig) ? 'a left shift' : '', nlrUp ? 'a raised NLR' : ''].filter(Boolean))}`,
      meaning: `A picture that favours bacterial infection or marked inflammation.${aec && aec.v < 0.04 ? ' Eosinophils are almost absent as well, a non-specific sign of acute stress.' : ''} CRP or procalcitonin and, where indicated, cultures help confirm it; steroids, surgery and trauma can produce the same picture.`
    })
    follow.add('CRP / procalcitonin'); follow.add('Blood culture (if fever)')
  }
  if (nrbcPresent && high(ig)) {
    together.push({ title: 'Nucleated red cells with immature granulocytes', meaning: 'Young red and white cells in the blood together (a leuco-erythroblastic picture) point to a marrow under heavy demand or disturbed. A peripheral smear review and a haematology opinion are advised.' })
    follow.add('Peripheral smear')
  }
  if (anaemic && microcytic && pltL === 'high') {
    together.push({ title: 'Microcytic anaemia with a raised platelet count', meaning: 'A common combination in iron deficiency, where the platelet count rises in response.' })
    follow.add('Iron studies (ferritin)')
  }
  if (alc && alc.v > LYMPHOCYTOSIS_ABOVE) {
    // Above the CLL threshold a reactive cause is no longer the default reading.
    together.push({
      title: 'Marked lymphocytosis',
      meaning: `Lymphocytes are above ${LYMPHOCYTOSIS_ABOVE} ×10⁹/L${high(aly) ? ', with atypical lymphocytes flagged' : ''}. In an adult a lymphoproliferative disorder such as CLL or lymphoma has to be ruled out: a smear review first, then flow cytometry (immunophenotyping) if the cells look abnormal or the count persists on repeat.${anaemic || pltLow ? ' The low haemoglobin or platelets alongside make this more pressing.' : ''} Glandular fever (EBV) and pertussis also cause it, and young children normally run higher counts.`
    })
    follow.add('Peripheral smear'); follow.add('Flow cytometry (if the cells look abnormal)')
  } else if ((high(aly) || (high(get('ALC')) && lead === 'lymphocytes')) && !pltLow && !tlcLow) {
    together.push({ title: 'Raised or atypical lymphocytes', meaning: 'Lymphocytes are raised or atypical with the other cell lines preserved. Most often this is reactive, as in a viral illness, and settles on its own; but the analyser cannot tell reactive from abnormal lymphoid cells, so a smear review decides, and a count or flag that persists on repeat needs review for a lymphoproliferative disorder.' })
    follow.add('Peripheral smear')
  }

  /* ---- one line for the whole count --------------------------------------------- */
  const redBase = RED[hbL][mcvL]
  const parts: string[] = []
  parts.push(redBase.ok
    ? (redPoints.length ? 'Haemoglobin and red-cell size are within range, with findings on the red-cell indices.' : 'Red-cell profile is within the reference interval.')
    : `${redBase.title}${redLean ? ` (${redLean})` : ''}.`)
  const whiteAdds = [
    high(ig) ? 'a left shift' : '', nlrUp ? `NLR ${fx(nlr!, 1)}` : '', high(aly) ? 'atypical lymphocytes' : '',
    anc && anc.v < 1.0 && !tlcLow ? 'neutropenia' : '', alc && alc.v < 1.0 && !tlcLow ? 'a low lymphocyte count' : ''
  ].filter(Boolean)
  parts.push(whiteBase.ok
    ? (whiteAdds.length ? `Total white-cell count is within range, with ${list(whiteAdds)}.`
      : diffOff ? `Total white-cell count is within range; ${diffOff}.` : 'White-cell profile is within the reference interval.')
    : `${whiteBase.title}${whiteAdds.length ? ` with ${list(whiteAdds)}` : ''}.`)
  const pltBase = PLATELET[pltL]
  parts.push(pltBase.ok
    ? (big ? 'Platelet count is within the reference interval, with larger platelets than usual.' : 'Platelet count is within the reference interval.')
    : `${pltBase.title}${sizeSeen ? (big ? ' with large platelets' : ' without large platelets') : ''}.`)
  if (together.length) parts.push(`Taken together: ${lower(together[0].title)}.`)

  const section = (key: ReadingSection['key'], t: Text, points: string[], grid: ReadingSection['grid'], cs: string[]): ReadingSection =>
    ({ key, title: t.title, meaning: t.meaning, ok: t.ok && points.length === 0, points, grid, codes: cs })
  const red = section('red', redBase, redPoints, { col: IDX[mcvL], row: hbL === 'normal' ? 0 : hbL === 'low' ? 1 : 2 },
    codes(hb, mcv, rbc, mch, mchc, rdwCv, rdwSd, nrbcPresent ? nrbc : undefined))
  const white = section('white', whiteRead, whitePoints, { col: lead === 'neutrophils' ? 0 : lead === 'balanced' ? 1 : 2, row: wbcL === 'high' ? 0 : wbcL === 'normal' ? 1 : 2 },
    codes(wbc, get('ANC'), get('ALC'), neutPct, lymPct, high(ig) ? ig : undefined, high(aly) ? aly : undefined, high(lic) ? lic : undefined))
  const platelet = section('platelet', pltBase, plateletPoints, null, codes(plt, mpv, plcr, high(pdw) ? pdw : undefined))

  return {
    red, white, platelet, indices, mentzer: mentzerOut,
    nlr: nlr != null && nlrBand != null ? { value: nlr, text: fx(nlr, 2), band: nlrBand, bands } : null,
    together,
    followUp: FOLLOW_ORDER.filter((f) => follow.has(f)),
    summary: parts.join(' '),
    ok: red.ok && white.ok && platelet.ok && together.length === 0
  }
}
