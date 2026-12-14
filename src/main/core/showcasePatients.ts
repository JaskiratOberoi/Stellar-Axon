/**
 * Patient and clinical-pattern catalogue for the showcase seeder.
 *
 * Each template describes one CBC pattern Axon's rules recognise. The values
 * sit in the H60's own units (10^9/L, g/L); the engine writes them straight
 * through the rules path, so the resulting sample carries the same alerts, the
 * same reading and the same delivery flow as a live analyser message.
 */

export interface PatientTemplate {
  /** Short clinical label shown nowhere in Axon itself, kept here for the code. */
  tag: string
  patientId: string
  name: string
  sex: 'M' | 'F'
  age: number
  /** Overrides applied on top of a sex-and-age-appropriate normal baseline. */
  values: Record<string, number>
  /** Codes the analyser should mark unreliable on this template (R flag). */
  suspect?: string[]
  /** Free-text OBX lines the analyser sent as suspect/comment messages. */
  messages?: string[]
  /** Minutes ago the analyser measured this sample. */
  ago: number
}

const MALE_ADULT: Record<string, number> = {
  WBC: 6.4, 'NEU#': 3.7, 'NEU%': 57.8, 'LYM#': 2.1, 'LYM%': 32.8,
  'MON#': 0.48, 'MON%': 7.5, 'EOS#': 0.14, 'EOS%': 2.2, 'BAS#': 0.03, 'BAS%': 0.5,
  'IG#': 0.02, 'IG%': 0.3,
  RBC: 5.08, HGB: 148, HCT: 44.2, MCV: 87.0, MCH: 29.1, MCHC: 335, RDW_CV: 12.7, RDW_SD: 40.8,
  PLT: 248, MPV: 9.6, PDW: 12.4, PCT: 0.238, P_LCR: 25.2, P_LCC: 62,
  NLR: 1.76, PLR: 118, MLR: 0.23, 'NRBC#': 0, 'NRBC%': 0,
  'ALY#': 0.03, 'ALY%': 0.5, 'LIC#': 0.02, 'LIC%': 0.3
}

const FEMALE_ADULT: Record<string, number> = {
  ...MALE_ADULT,
  RBC: 4.55, HGB: 132, HCT: 39.4, PLT: 268, PCT: 0.256, 'NEU#': 3.4, 'LYM#': 2.0
}

const CHILD: Record<string, number> = {
  ...MALE_ADULT,
  WBC: 7.9, 'NEU#': 3.4, 'NEU%': 43.0, 'LYM#': 3.6, 'LYM%': 45.6, 'MON#': 0.56, 'MON%': 7.1,
  RBC: 4.72, HGB: 128, HCT: 38.1, MCV: 80.6, MCH: 27.1, MCHC: 336,
  PLT: 304, PCT: 0.284
}

function base(sex: 'M' | 'F', age: number): Record<string, number> {
  if (age < 14) return { ...CHILD }
  return sex === 'M' ? { ...MALE_ADULT } : { ...FEMALE_ADULT }
}

/** Build a pattern on top of the age/sex baseline. */
function pattern(
  tag: string,
  patientId: string,
  name: string,
  sex: 'M' | 'F',
  age: number,
  ago: number,
  override: Record<string, number>,
  extras: { suspect?: string[]; messages?: string[] } = {}
): PatientTemplate {
  return { tag, patientId, name, sex, age, ago, values: { ...base(sex, age), ...override }, ...extras }
}

export const SHOWCASE_PATIENTS: PatientTemplate[] = [
  pattern('normal-male', 'HSP-0048271', 'Daniel Okafor', 'M', 34, 18, {}),
  pattern('normal-female', 'HSP-0048270', 'Priya Ramaswamy', 'F', 28, 44, {}),
  pattern('normal-child', 'HSP-0048259', 'Leo Marchetti', 'M', 9, 63, {}),
  pattern(
    'iron-deficiency', 'HSP-0048266', 'Aarti Deshmukh', 'F', 32, 95,
    { RBC: 4.55, HGB: 92, HCT: 29.8, MCV: 68.4, MCH: 20.3, MCHC: 298, RDW_CV: 21.8, RDW_SD: 54.2,
      PLT: 452, PCT: 0.419, MPV: 9.3, PDW: 12.8, PLR: 212, MLR: 0.24 }
  ),
  pattern(
    'beta-thal-trait', 'HSP-0048254', 'Khalid Al-Harbi', 'M', 24, 148,
    { RBC: 6.42, HGB: 128, HCT: 39.6, MCV: 61.7, MCH: 19.9, MCHC: 323, RDW_CV: 14.2, RDW_SD: 36.8 }
  ),
  pattern(
    'b12-deficiency', 'HSP-0048249', 'Margaret Whitcombe', 'F', 68, 172,
    { RBC: 3.08, HGB: 94, HCT: 30.6, MCV: 109.3, MCH: 36.2, MCHC: 331, RDW_CV: 16.8, RDW_SD: 58.4,
      PLT: 128, PCT: 0.124, 'LYM%': 24.0, 'NEU%': 65.1 },
    { messages: ['Macrocytes?'] }
  ),
  pattern(
    'bacterial-infection', 'HSP-0048244', 'Marcus Delacroix', 'M', 45, 212,
    { WBC: 16.8, 'NEU#': 13.2, 'NEU%': 78.6, 'LYM#': 1.9, 'LYM%': 11.3, 'MON#': 1.42, 'MON%': 8.5,
      'EOS#': 0.1, 'EOS%': 0.6, 'BAS#': 0.03, 'BAS%': 0.2, 'IG#': 0.14, 'IG%': 0.8,
      NLR: 6.9, PLR: 155, MLR: 0.75 },
    { messages: ['Left shift?'] }
  ),
  pattern(
    'viral-lymphocytosis', 'HSP-0048237', 'Emilia Kovacs', 'F', 19, 260,
    { WBC: 11.4, 'NEU#': 3.1, 'NEU%': 27.2, 'LYM#': 7.2, 'LYM%': 63.2, 'MON#': 0.9, 'MON%': 7.9,
      'EOS#': 0.14, 'EOS%': 1.2, 'ALY#': 0.42, 'ALY%': 3.7, NLR: 0.43, PLR: 44, MLR: 0.13 }
  ),
  pattern(
    'eosinophilia', 'HSP-0048230', 'Connor Hughes', 'M', 22, 318,
    { WBC: 9.6, 'NEU#': 4.9, 'NEU%': 51.0, 'LYM#': 2.4, 'LYM%': 25.0, 'MON#': 0.5, 'MON%': 5.2,
      'EOS#': 1.76, 'EOS%': 18.3, 'BAS#': 0.05, 'BAS%': 0.5 }
  ),
  pattern(
    'dengue-day5', 'HSP-0048221', 'Suresh Tharakan', 'M', 29, 410,
    { WBC: 2.6, 'NEU#': 0.86, 'NEU%': 33.1, 'LYM#': 1.44, 'LYM%': 55.4, 'MON#': 0.28, 'MON%': 10.8,
      'EOS#': 0.01, 'EOS%': 0.4, 'BAS#': 0.01, 'BAS%': 0.3,
      HGB: 162, HCT: 48.4, PLT: 58, PCT: 0.054, MPV: 11.7, PDW: 15.2,
      NLR: 0.6, PLR: 40, 'ALY#': 0.24, 'ALY%': 9.2, 'LIC#': 0.03, 'LIC%': 1.1 },
    { messages: ['Atypical lymphocytes?'] }
  ),
  pattern(
    'sepsis-critical', 'HSP-0048214', 'Yvonne Baptiste', 'F', 72, 522,
    { WBC: 1.4, 'NEU#': 0.5, 'NEU%': 35.7, 'LYM#': 0.6, 'LYM%': 42.9, 'MON#': 0.26, 'MON%': 18.6,
      'EOS#': 0.03, 'EOS%': 2.1, 'BAS#': 0.01, 'BAS%': 0.7, 'IG#': 0.11, 'IG%': 7.9,
      HGB: 96, HCT: 30.4, PLT: 48, PCT: 0.046, NLR: 0.83, MLR: 0.43 },
    { messages: ['Left shift?', 'Blasts?'] }
  ),
  pattern(
    'febrile-neutropenia', 'HSP-0048208', 'Hannah Novak', 'F', 55, 640,
    { WBC: 0.8, 'NEU#': 0.28, 'NEU%': 35.0, 'LYM#': 0.4, 'LYM%': 50.0, 'MON#': 0.1, 'MON%': 12.5,
      'EOS#': 0.01, 'EOS%': 1.3, 'BAS#': 0.01, 'BAS%': 1.2,
      RBC: 3.08, HGB: 92, HCT: 27.4, MCV: 89.0, MCH: 29.8, MCHC: 336,
      PLT: 42, PCT: 0.038, NLR: 0.7, PLR: 105 },
    { messages: ['Post-chemotherapy'] }
  ),
  pattern(
    'ckd-anemia', 'HSP-0048199', 'Peter Hendrickson', 'M', 61, 780,
    { RBC: 3.28, HGB: 94, HCT: 29.1, MCV: 88.7, MCH: 28.6, MCHC: 323, RDW_CV: 13.2, RDW_SD: 42.6,
      PLT: 194, PCT: 0.182 }
  ),
  pattern(
    'polycythemia', 'HSP-0048193', 'Finn Haugen', 'M', 58, 915,
    { RBC: 6.42, HGB: 198, HCT: 58.6, MCV: 91.3, MCH: 30.8, MCHC: 338, RDW_CV: 13.0, RDW_SD: 42.4,
      WBC: 12.2, 'NEU#': 7.9, 'NEU%': 64.8, 'LYM#': 2.8, 'LYM%': 23.0, 'MON#': 1.08, 'MON%': 8.8,
      'EOS#': 0.3, 'EOS%': 2.5, 'BAS#': 0.14, 'BAS%': 1.2,
      PLT: 512, PCT: 0.481, NLR: 2.82, PLR: 183 }
  ),
  pattern(
    'pregnancy-anemia', 'HSP-0048188', 'Chiamaka Eze', 'F', 31, 1080,
    { RBC: 3.84, HGB: 104, HCT: 32.6, MCV: 84.9, MCH: 27.1, MCHC: 319, RDW_CV: 13.9,
      WBC: 10.8, 'NEU#': 7.4, 'NEU%': 68.5, 'LYM#': 2.3, 'LYM%': 21.3,
      PLT: 142, PCT: 0.136 }
  ),
  pattern(
    'cml-suspect', 'HSP-0048180', 'Ravi Krishnamoorthy', 'M', 52, 1340,
    { WBC: 94.6, 'NEU#': 67.1, 'NEU%': 70.9, 'LYM#': 5.6, 'LYM%': 5.9,
      'MON#': 6.4, 'MON%': 6.8, 'EOS#': 4.1, 'EOS%': 4.3, 'BAS#': 5.3, 'BAS%': 5.6,
      'IG#': 6.2, 'IG%': 6.5,
      RBC: 3.84, HGB: 112, HCT: 35.2, MCV: 91.6, MCH: 29.2,
      PLT: 648, PCT: 0.586, NLR: 11.98, PLR: 116, MLR: 1.14,
      'ALY#': 0.22, 'ALY%': 0.2, 'LIC#': 0.44, 'LIC%': 0.5 },
    { suspect: ['NEU#', 'NEU%', 'LYM#', 'LYM%'], messages: ['Immature granulocytes present?', 'Left shift?'] }
  ),
  pattern(
    'itp', 'HSP-0048174', 'Beatrice Lindqvist', 'F', 24, 1620,
    { PLT: 18, PCT: 0.019, MPV: 12.2, PDW: 17.2 },
    { messages: ['Platelet clumps?'] }
  ),
  pattern(
    'reactive-thrombocytosis', 'HSP-0048168', 'Oleg Vasilenko', 'M', 50, 1875,
    { PLT: 686, PCT: 0.648, P_LCC: 165, PLR: 326 }
  ),
  pattern(
    'pancytopenia', 'HSP-0048161', 'Grace Mukisa', 'F', 44, 2210,
    { WBC: 1.6, 'NEU#': 0.68, 'NEU%': 42.5, 'LYM#': 0.78, 'LYM%': 48.8, 'MON#': 0.12, 'MON%': 7.5,
      'EOS#': 0.01, 'EOS%': 0.7, 'BAS#': 0.01, 'BAS%': 0.5,
      RBC: 2.74, HGB: 82, HCT: 25.8, MCV: 94.2, MCH: 29.9, MCHC: 318,
      PLT: 36, PCT: 0.032, NLR: 0.87 }
  ),
  pattern(
    'leukoerythroblastic', 'HSP-0048154', 'Fatima Rahimi', 'F', 49, 2580,
    { WBC: 14.2, 'NEU#': 10.1, 'NEU%': 71.1, 'LYM#': 2.4, 'LYM%': 16.9, 'MON#': 1.3, 'MON%': 9.2,
      'EOS#': 0.26, 'EOS%': 1.8, 'BAS#': 0.14, 'BAS%': 1.0, 'IG#': 0.38, 'IG%': 2.7,
      RBC: 3.64, HGB: 102, HCT: 32.1, MCV: 88.2, MCH: 28.0,
      'NRBC#': 0.12, 'NRBC%': 0.8, PLT: 212, PCT: 0.202, 'ALY#': 0.18, 'ALY%': 1.3 },
    { messages: ['NRBCs present', 'Immature granulocytes present?'] }
  ),
  pattern(
    'dehydration', 'HSP-0048147', 'Walter Pembroke', 'M', 65, 2920,
    { RBC: 5.74, HGB: 176, HCT: 52.4, MCV: 91.3, MCH: 30.7, PLT: 324, PCT: 0.304 }
  )
]
