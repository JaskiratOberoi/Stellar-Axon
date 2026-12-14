import { buildH60Message } from './edanH60'
import { SHOWCASE_PATIENTS, type PatientTemplate } from './showcasePatients'
import { paintPltHistogram, paintRbcHistogram, paintScattergram, paintWbcHistogram } from './showcaseBitmaps'

export type SimKind = 'normal' | 'abnormal' | 'critical' | 'dengue' | 'suspect' | 'faulty'

/** A healthy adult panel in the H60's own units (10^9/L, g/L). */
const NORMAL: Record<string, number> = {
  WBC: 6.8, 'NEU#': 4.05, 'NEU%': 59.6, 'LYM#': 2.04, 'LYM%': 30.0, 'MON#': 0.48, 'MON%': 7.1,
  'EOS#': 0.19, 'EOS%': 2.8, 'BAS#': 0.03, 'BAS%': 0.5,
  RBC: 4.82, HGB: 142, HCT: 42.6, MCV: 88.4, MCH: 29.5, MCHC: 333, RDW_CV: 12.9, RDW_SD: 41.2,
  PLT: 268, MPV: 9.4, PDW: 12.1, PCT: 0.252, P_LCR: 24.3, P_LCC: 65,
  NLR: 1.99, PLR: 131, MLR: 0.24, 'NRBC#': 0, 'NRBC%': 0, 'ALY#': 0.04, 'ALY%': 0.6, 'LIC#': 0.02, 'LIC%': 0.3,
  'IG#': 0.01, 'IG%': 0.1
}

const CASES: Record<SimKind, { name: string; values: Record<string, number>; suspect?: string[]; extra?: string[] }> = {
  normal: { name: 'TEST NORMAL', values: {} },
  // Iron-deficiency picture from the lecture: Hb 9.4, MCV 69.5, RDW 21.5.
  abnormal: {
    name: 'TEST IRON DEFICIENCY',
    values: { RBC: 4.35, HGB: 94, HCT: 30.2, MCV: 69.5, MCH: 21.6, MCHC: 311, RDW_CV: 21.5, RDW_SD: 52.0, PLT: 432, PCT: 0.4, PLR: 212 }
  },
  // Day 10 after chemotherapy: WBC 900, ANC 300, platelets 60,000, Hb 8.9.
  critical: {
    name: 'TEST FEBRILE NEUTROPENIA',
    values: {
      WBC: 0.9, 'NEU#': 0.3, 'NEU%': 33.3, 'LYM#': 0.45, 'LYM%': 50.0, 'MON#': 0.12, 'MON%': 13.3,
      'EOS#': 0.02, 'EOS%': 2.2, 'BAS#': 0.01, 'BAS%': 1.1,
      RBC: 3.02, HGB: 89, HCT: 26.8, PLT: 60, PCT: 0.056, NLR: 0.67, PLR: 133
    }
  },
  // The H60 screen photographed in the lab on 2026-12-11: differential marked
  // unreliable (R) with the WBC flag "Atypical lymphocytes?". How the H60 puts
  // that flag text on the wire is not yet confirmed, so the row below is a guess.
  suspect: {
    name: 'TEST ATYPICAL LYMPHOCYTES',
    values: {
      WBC: 5.6, 'NEU#': 4.12, 'NEU%': 73.5, 'LYM#': 0.85, 'LYM%': 15.2, 'MON#': 0.24, 'MON%': 4.3,
      'EOS#': 0.23, 'EOS%': 4.1, 'BAS#': 0.16, 'BAS%': 2.9, MLR: 0.28,
      RBC: 4.72, HGB: 129, HCT: 38.2, MCV: 80.9, MCH: 27.4, MCHC: 339, RDW_CV: 13.3, RDW_SD: 43.2,
      NLR: 4.85, PLR: 401.02, PLT: 341, MPV: 11.4, PDW: 15.1, PCT: 0.39, P_LCR: 37.8, P_LCC: 129,
      'ALY#': 0.33, 'ALY%': 5.8, 'LIC#': 0, 'LIC%': 0.1, 'IG#': 0, 'IG%': 0
    },
    suspect: ['NEU#', 'NEU%', 'LYM#', 'LYM%', 'MON#', 'MON%', 'NLR', 'PLR'],
    extra: ['OBX||ST|0|WBC Flag|Atypical lymphocytes?||||||']
  },
  // Impossible figures the lab's H60 has actually sent: a negative NLR, a large-platelet
  // count above the platelet count, and a PLR that does not match its own counts.
  faulty: {
    name: 'TEST IMPOSSIBLE VALUES',
    values: { NLR: -0.83, PLR: 8090.36, P_LCC: 3280 }
  },
  // Day 5 dengue: leukopenia, platelets 58,000, reactive lymphocytes raised.
  dengue: {
    name: 'TEST DENGUE PATTERN',
    values: {
      WBC: 2.8, 'NEU#': 0.98, 'NEU%': 35.0, 'LYM#': 1.46, 'LYM%': 52.1, 'MON#': 0.28, 'MON%': 10.0,
      HGB: 158, HCT: 47.8, PLT: 58, PCT: 0.055, MPV: 11.6, NLR: 0.67, PLR: 40, 'ALY#': 0.22, 'ALY%': 7.7
    }
  }
}

let counter = 0

export function buildSimulated(kind: SimKind): Buffer {
  const c = CASES[kind]
  counter++
  const sampleId = `SIM${String(Date.now()).slice(-6)}${counter}`
  return buildH60Message({
    sampleId,
    patientName: c.name,
    values: { ...NORMAL, ...c.values },
    suspect: c.suspect,
    extraSegments: c.extra
  })
}

function buildPatientMessage(p: PatientTemplate, index: number, now: Date): { body: Buffer; receivedAt: string } {
  const measuredAt = new Date(now.getTime() - p.ago * 60_000)
  // Accession numbers run on from one import to the next; six-digit barcodes
  // match what most labs scan onto a tube.
  const sampleId = `A${String(261200 + index).padStart(7, '0')}`
  const histoInput = {
    wbc: {
      neu: p.values['NEU#'] ?? 0, lym: p.values['LYM#'] ?? 0, mon: p.values['MON#'] ?? 0,
      eos: p.values['EOS#'] ?? 0, bas: p.values['BAS#'] ?? 0
    },
    rbc: { mcv: p.values.MCV ?? 90, rdwCv: p.values.RDW_CV ?? 13, count: p.values.RBC ?? 4.5 },
    plt: { mpv: p.values.MPV ?? 9.5, pdw: p.values.PDW ?? 12, count: p.values.PLT ?? 250 }
  }
  const body = buildH60Message({
    sampleId,
    patientId: p.patientId,
    patientName: p.name,
    sex: p.sex,
    values: p.values,
    suspect: p.suspect,
    graphs: [
      { code: 'WBC', name: 'WBC Histogram', kind: 'BMP', data: paintWbcHistogram({ ...histoInput, seed: index * 7919 + 101 }) },
      { code: 'RBC', name: 'RBC Histogram', kind: 'BMP', data: paintRbcHistogram({ ...histoInput, seed: index * 7919 + 203 }) },
      { code: 'PLT', name: 'PLT Histogram', kind: 'BMP', data: paintPltHistogram({ ...histoInput, seed: index * 7919 + 307 }) },
      { code: 'DIFF', name: 'DIFF Scattergram', kind: 'BMP', data: paintScattergram({ ...histoInput, seed: index * 7919 + 409 }) }
    ],
    extraSegments: p.messages?.map((m) => `OBX||ST|0|WBC Flag|${m}||||||`),
    at: measuredAt
  })
  // Received a minute or two after measurement — most analyser links push
  // results to the LIS as soon as the run completes, with a short post-print delay.
  return { body, receivedAt: new Date(measuredAt.getTime() + 90_000).toISOString() }
}

export function buildShowcaseMessages(at = new Date()): Array<{ body: Buffer; receivedAt: string }> {
  // Oldest first so the worklist (ordered by id descending) ends up with the
  // most recent sample at the top, as a live import would.
  const ordered = [...SHOWCASE_PATIENTS].sort((a, b) => b.ago - a.ago)
  return ordered.map((p, i) => buildPatientMessage(p, i, at))
}
