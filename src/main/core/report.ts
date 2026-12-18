/**
 * The printable report for one sample: results, the analyser's graphs and the
 * reading, as one self-contained HTML page (no scripts, no outside files) that
 * the window layer turns into a PDF. Kept free of Electron so it can be tested.
 */
import {
  RED_SQUARE, WHITE_SQUARE, dateTimeOf, isHigh, isLow, isSuspect, notMeasured, prettyUnit, screenColumns
} from '../../shared/format'
import type { Observation, Reading, ReadingSection, SampleDetail } from '../../shared/types'

const LEVEL = { critical: 'Critical', abnormal: 'Abnormal', normal: 'Normal' } as const
const SECTION_NAME = { red: 'Red cells', white: 'White cells', platelet: 'Platelets' } as const

const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/** Only image data: URLs go into the page; anything else the analyser sent is left out. */
const safeImage = (url: string): boolean => /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(url)

/** A file name for the report that is safe on Windows, macOS and Linux. */
export function reportFileName(sample: Pick<SampleDetail, 'sampleId' | 'patientName'>): string {
  const clean = (s: string): string => s.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 40)
  const parts = [clean(sample.sampleId) || 'sample', clean(sample.patientName)].filter(Boolean)
  return `Axon-report-${parts.join('-')}.pdf`
}

function rangeBar(o: Observation): string {
  if (o.refLow === null || o.refHigh === null || o.refHigh <= o.refLow || o.numeric === null) return ''
  const t = (o.numeric - o.refLow) / (o.refHigh - o.refLow)
  const pos = Math.max(3, Math.min(97, 25 + t * 50))
  const out = o.numeric < o.refLow || o.numeric > o.refHigh
  return `<span class="bar"><span class="bar-normal"></span><span class="bar-mark${out ? ' out' : ''}" style="left:${pos.toFixed(1)}%"></span></span>`
}

function resultRow(o: Observation): string {
  const high = isHigh(o.flag)
  const low = isLow(o.flag)
  const flags = [isSuspect(o.flag) ? '<span class="flag f-r">R</span>' : '', high ? '<span class="flag f-h">H</span>' : '', low ? '<span class="flag f-l">L</span>' : ''].join('')
  const value = notMeasured(o.value) ? '<span class="none">not measured</span>' : esc(o.value)
  const range = o.refLow !== null && o.refHigh !== null && o.refHigh > o.refLow ? `${o.refLow} – ${o.refHigh}` : o.refRange
  return `<tr class="${high ? 'hi' : low ? 'lo' : ''}">
    <td class="code">${esc(o.code)}${o.researchOnly ? ' <span class="ruo">RUO</span>' : ''}</td>
    <td class="name">${esc(o.name.replace(' (absolute)', ', count'))}</td>
    <td class="val">${value}${o.edited ? '<sup>*</sup>' : ''}</td>
    <td class="unit">${esc(prettyUnit(o.unit))}</td>
    <td class="flags">${flags}</td>
    <td class="ref">${esc(range)}</td>
    <td class="barcell">${rangeBar(o)}</td>
    <td class="prev">${o.previous ? esc(o.previous.value) : ''}</td>
  </tr>`
}

function resultsHtml(sample: SampleDetail): string {
  const anyPrevious = sample.observations.some((o) => o.previous)
  const tables = screenColumns(sample.observations).map((col) => `
    <table class="results${anyPrevious ? '' : ' no-prev'}">
      <thead>
        <tr class="group"><th colspan="8">${esc(col.title)}</th></tr>
        <tr><th>Code</th><th>Parameter</th><th class="val">Result</th><th>Unit</th><th></th><th>Reference range</th><th></th><th class="prev">Previous</th></tr>
      </thead>
      <tbody>${col.rows.map(resultRow).join('')}</tbody>
    </table>`).join('')
  const legend = [
    '<b>H</b> above the reference range',
    '<b>L</b> below the reference range',
    '<b>R</b> marked unreliable by the analyser',
    sample.observations.some((o) => o.researchOnly) ? '<b>RUO</b> research use only on the analyser, not a reportable result' : '',
    sample.observations.some((o) => o.edited) ? '<b>*</b> changed in review, see below' : ''
  ].filter(Boolean).join(' · ')
  return `${tables}<p class="legend">${legend}</p>`
}

function findingsHtml(sample: SampleDetail): string {
  if (sample.alerts.length === 0 && sample.analyserMessages.length === 0) return ''
  const alerts = sample.alerts.map((a) => `
    <div class="finding sev-${a.severity}">
      <p><b>${esc(a.title)}</b> ${esc(a.message)}</p>
      ${a.action ? `<p class="action">${esc(a.action)}</p>` : ''}
    </div>`).join('')
  const messages = sample.analyserMessages.length === 0 ? '' : `
    <div class="finding sev-info">
      <p><b>Messages from the analyser</b></p>
      <ul>${sample.analyserMessages.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>
    </div>`
  return `<section><h2>Findings</h2>${alerts}${messages}</section>`
}

function editsHtml(sample: SampleDetail): string {
  if (sample.edits.length === 0) return ''
  return `<section class="keep">
    <h2>Values changed in review</h2>
    <table class="plain">
      <thead><tr><th>Parameter</th><th>Analyser value</th><th>Changed to</th><th>By</th><th>Reason</th><th>When</th></tr></thead>
      <tbody>${sample.edits.map((e) => `<tr><td class="code">${esc(e.code)}</td><td class="num">${esc(e.oldValue)}</td><td class="num">${esc(e.newValue)}</td><td>${esc(e.user)}</td><td>${esc(e.reason)}</td><td>${esc(dateTimeOf(e.at))}</td></tr>`).join('')}</tbody>
    </table>
  </section>`
}

function graphsHtml(sample: SampleDetail): string {
  const graphs = sample.graphs.filter((g) => safeImage(g.dataUrl))
  const body = graphs.length === 0
    ? '<p class="muted">The analyser sent the numbers only: no histograms or scattergrams came with this result.</p>'
    : `<div class="graphs">${graphs.map((g) => `<figure><img src="${g.dataUrl}" alt="${esc(g.name)}"><figcaption>${esc(g.name)}</figcaption></figure>`).join('')}</div>`
  return `<section class="${graphs.length > 0 ? 'page' : 'keep'}"><h2>Graphs</h2>${body}</section>`
}

function square(sq: typeof RED_SQUARE, at: { col: number; row: number }): string {
  const cells = sq.labels.map((row, r) => `<span class="sq-side">${esc(sq.rows[r])}</span>${row.map((label, c) => {
    const on = at.row === r && at.col === c
    const fine = sq.normal[0] === r && sq.normal[1] === c
    return `<span class="sq-cell${on ? (fine ? ' on fine' : ' on') : ''}">${esc(label)}</span>`
  }).join('')}`).join('')
  return `<div class="square"><span></span>${sq.cols.map((c) => `<span class="sq-head">${esc(c)}</span>`).join('')}${cells}</div>`
}

function sectionCard(s: ReadingSection, figure = '', extra = ''): string {
  return `<div class="card">
    <h3>${SECTION_NAME[s.key]}</h3>
    ${figure}
    <p class="title${s.ok ? ' ok' : ''}">${esc(s.title)}</p>
    <p>${esc(s.meaning)}</p>
    ${s.points.length > 0 ? `<ul>${s.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    ${extra}
  </div>`
}

function mentzerHtml(m: NonNullable<Reading['mentzer']>): string {
  // Eight either side of the cut, so it sits in the middle; a value beyond the ends is drawn at the end.
  const at = Math.min(97, Math.max(3, ((m.value - (m.cut - 8)) / 16) * 100))
  return `<div class="scale${m.applied ? '' : ' off'}">
    <p class="scale-head"><b>Mentzer index ${esc(m.text)}</b> <span>MCV ${esc(m.mcv)} ÷ RBC ${esc(m.rbc)}</span></p>
    <div class="track two">
      <span class="zone${m.applied && m.side === 'below' ? ' on' : ''}"></span><span class="zone${m.applied && m.side === 'above' ? ' on' : ''}"></span>
      <span class="mark" style="left:${at.toFixed(1)}%"></span>
    </div>
    <div class="track-legend"><span>Below ${m.cut}: thalassaemia trait</span><span>Above ${m.cut}: iron deficiency</span></div>
    <p><b>${esc(m.headline)}.</b> ${esc(m.reading)}</p>
  </div>`
}

function nlrHtml(nlr: NonNullable<Reading['nlr']>): string {
  const b = nlr.bands[nlr.band]
  const span = (b.to ?? b.from * 2) - b.from
  const within = Math.min(0.94, Math.max(0.06, (nlr.value - b.from) / span))
  const at = ((nlr.band + within) / nlr.bands.length) * 100
  const cols = `style="grid-template-columns:repeat(${nlr.bands.length},1fr)"`
  return `<div class="scale">
    <p class="scale-head"><b>NLR ${esc(nlr.text)}</b> <span>${esc(b.label)}</span></p>
    <div class="track" ${cols}>
      ${nlr.bands.map((_, i) => `<span class="zone${i === nlr.band ? ' on' : ''}"></span>`).join('')}
      <span class="mark" style="left:${at.toFixed(1)}%"></span>
    </div>
    <div class="track-legend grid" ${cols}>
      ${nlr.bands.map((s, i) => `<span class="${i === nlr.band ? 'on' : ''}">${esc(s.label)}<i>${i === 0 ? `under ${s.to}` : s.to == null ? `${s.from} and over` : `${s.from} – ${s.to}`}</i></span>`).join('')}
    </div>
    <p><b>${esc(b.label)}:</b> ${esc(b.meaning)}.</p>
  </div>`
}

function readingHtml(r: Reading | null): string {
  if (!r) {
    return `<section class="keep"><h2>Reading analysis</h2>
      <p class="muted">This count cannot be read as a pattern. A reading needs a usable haemoglobin, MCV, white cell count and platelet count, and one of them is missing or was rejected by the plausibility checks.</p>
    </section>`
  }
  const indices = r.indices.length === 0 ? '' : `
    <div class="card">
      <h3>Calculated indices</h3>
      <table class="plain">
        <tbody>${r.indices.map((x) => `<tr>
          <td><b>${esc(x.label)}</b><br><span class="muted">${esc(x.formula)}</span></td>
          <td class="num${x.flag ? ' flagged' : ''}">${esc(x.text)}</td>
          <td>${esc(x.reading)}${x.source === 'calculated' && x.key !== 'mentzer' ? ' Worked out by Axon from the counts.' : ''}</td>
        </tr>`).join('')}</tbody>
      </table>
      <p class="muted small">The usual NLR step is the range the analyser sends with it; the steps above are published adult values, and the analyser does not send the patient's age, so none of them are adjusted for children.</p>
    </div>`
  const together = r.together.length === 0
    ? '<p>Read together, the three cell lines make no combined pattern beyond the readings above.</p>'
    : r.together.map((t) => `<p class="title">${esc(t.title)}</p><p>${esc(t.meaning)}</p>`).join('')
  const followUp = r.followUp.length === 0 ? '' : `
    <p class="follow"><b>Tests that may help, at the treating doctor's discretion</b></p>
    <ul>${r.followUp.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`
  return `<section class="page">
    <h2>Reading analysis</h2>
    <div class="summary${r.ok ? ' ok' : ''}">
      <b>${r.ok ? 'Nothing stands out in this count' : 'What this count says'}</b>
      <p>${esc(r.summary)}</p>
    </div>
    ${sectionCard(r.red, r.red.grid ? square(RED_SQUARE, r.red.grid) : '', r.mentzer ? mentzerHtml(r.mentzer) : '')}
    ${sectionCard(r.white, r.white.grid ? square(WHITE_SQUARE, r.white.grid) : '', r.nlr ? nlrHtml(r.nlr) : '')}
    ${sectionCard(r.platelet)}
    ${indices}
    <div class="card">
      <h3>The three cell lines together</h3>
      ${together}
      ${followUp}
    </div>
    <ul class="notes">
      <li>This is a pattern-based reading, not a diagnosis. It is produced for the reviewer and is not sent to the LIS.</li>
      <li>Normal counts and indices do not exclude a serious infection, least of all early in an illness, and a single value matters less than its trend on repeat testing.</li>
      <li>Cell markers and platelet indices are analyser-derived, and an analyser can miss malaria parasites, atypical cells and band forms: where the picture does not fit, a peripheral smear settles it.</li>
    </ul>
  </section>`
}

const CSS = `
@page { size: A4; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 9.5pt/1.45 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif; color: #1c1a2b; }
.num, .val, .code, .ref, .prev { font-variant-numeric: tabular-nums; }
.muted { color: #5b596b; } .small { font-size: 8pt; }
h2 { font-size: 12.5pt; font-weight: 650; margin: 0 0 8pt; padding-bottom: 4pt; border-bottom: 1.5pt solid #1c1a2b; break-after: avoid; }
h3 { font-size: 10.5pt; font-weight: 650; margin-bottom: 6pt; break-after: avoid; }
section { margin-top: 16pt; }
section.page { break-before: page; margin-top: 0; }
.keep, .card, .finding, figure, .summary, .scale, .square, tr { break-inside: avoid; }
ul { padding-left: 14pt; } li { margin-top: 2pt; }

.head { display: flex; justify-content: space-between; align-items: flex-end; padding-bottom: 8pt; border-bottom: 2.5pt solid #4f3fd0; }
.brand { display: flex; align-items: center; gap: 5pt; font-size: 9pt; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: #4f3fd0; }
.brand svg { width: 11pt; height: 11pt; flex: none; }
.brand .by { font-weight: 400; color: #5b596b; }
.head h1 { font-size: 19pt; font-weight: 650; letter-spacing: -0.01em; line-height: 1.15; }
.level { font-size: 9pt; font-weight: 700; padding: 3pt 9pt; border-radius: 99pt; }
.level-critical { background: #fde8e6; color: #b3261e; }
.level-abnormal { background: #fdf0c8; color: #8a4b06; }
.level-normal { background: #dcf3e6; color: #19693f; }
.who { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8pt 14pt; margin-top: 10pt; padding: 9pt 11pt; background: #f4f3f9; border-radius: 6pt; }
.who dt { font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.06em; color: #5b596b; }
.who dd { font-weight: 600; overflow-wrap: anywhere; }

.finding { border-left: 3pt solid #8a4b06; background: #fdf7e3; padding: 6pt 9pt; margin-bottom: 5pt; border-radius: 0 4pt 4pt 0; }
.finding.sev-critical { border-color: #b3261e; background: #fdeeec; }
.finding.sev-info { border-color: #1f5fae; background: #edf4fd; }
.finding .action { margin-top: 2pt; color: #3a384a; }

table { width: 100%; border-collapse: collapse; }
table.results { margin-bottom: 8pt; break-inside: avoid; }
thead { display: table-header-group; }
th { white-space: nowrap; text-align: left; font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: #5b596b; padding: 3pt 5pt; border-bottom: 0.75pt solid #c9c7d6; }
tr.group th { font-size: 10pt; text-transform: none; letter-spacing: 0; color: #1c1a2b; background: #f4f3f9; border-bottom: 0; padding: 4pt 6pt; }
td { padding: 1.5pt 5pt; line-height: 1.25; border-bottom: 0.5pt solid #e6e5ee; vertical-align: middle; }
td.code { font-weight: 650; width: 12%; white-space: nowrap; }
td.name { width: 31%; color: #3a384a; }
td.val, th.val { text-align: right; width: 12%; }
td.val { font-weight: 650; font-size: 10pt; }
td.unit { width: 9%; color: #5b596b; font-size: 8.5pt; }
td.flags { width: 7%; white-space: nowrap; }
td.ref { width: 13%; color: #3a384a; white-space: nowrap; }
td.barcell { width: 9%; }
td.prev, th.prev { text-align: right; width: 8%; color: #5b596b; }
.no-prev .prev { display: none; }
tr.hi td.val { color: #b3261e; } tr.lo td.val { color: #1f5fae; }
.none { font-weight: 400; font-size: 8.5pt; color: #5b596b; }
.flag { display: inline-block; min-width: 11pt; text-align: center; font-size: 7.5pt; font-weight: 700; border-radius: 3pt; padding: 0 2pt; margin-right: 2pt; }
.f-h { background: #fde8e6; color: #b3261e; } .f-l { background: #e3eefc; color: #1f5fae; } .f-r { background: #fdf0c8; color: #8a4b06; }
.ruo { font-size: 6.5pt; font-weight: 600; color: #5b596b; border: 0.5pt solid #c9c7d6; border-radius: 3pt; padding: 0 2pt; }
.bar { position: relative; display: block; height: 4pt; background: #e6e5ee; border-radius: 2pt; }
.bar-normal { position: absolute; left: 25%; width: 50%; top: 0; bottom: 0; background: #a9dcc0; }
.bar-mark { position: absolute; top: -2pt; width: 2.4pt; height: 8pt; margin-left: -1.2pt; border-radius: 1pt; background: #19693f; }
.bar-mark.out { background: #b3261e; }
.legend { font-size: 8pt; color: #5b596b; }
table.plain td { vertical-align: top; padding: 4pt 5pt; line-height: 1.4; }
table.plain td.num { font-weight: 650; white-space: nowrap; }
td.flagged { color: #b3261e; }

.graphs { display: grid; grid-template-columns: 1fr 1fr; gap: 12pt; }
figure { border: 0.75pt solid #c9c7d6; border-radius: 6pt; padding: 8pt; text-align: center; }
figure img { max-width: 100%; max-height: 200pt; object-fit: contain; image-rendering: auto; }
figcaption { margin-top: 5pt; font-size: 8.5pt; font-weight: 600; color: #3a384a; }

.summary { border: 0.75pt solid #e2c98a; background: #fdf7e3; border-radius: 6pt; padding: 8pt 11pt; margin-bottom: 10pt; }
.summary.ok { border-color: #a9dcc0; background: #edf8f1; }
.card { border: 0.75pt solid #c9c7d6; border-radius: 6pt; padding: 10pt 11pt; margin-bottom: 9pt; }
.card .title { font-weight: 650; font-size: 10.5pt; color: #8a4b06; margin-top: 2pt; }
.card .title.ok { color: #19693f; }
.card .follow { margin-top: 8pt; }
.square { display: grid; grid-template-columns: 62pt repeat(3, 1fr); gap: 2.5pt; margin-bottom: 8pt; font-size: 8pt; }
.sq-head, .sq-side { color: #5b596b; font-weight: 600; font-size: 7.5pt; }
.sq-head { text-align: center; } .sq-side { align-self: center; }
.sq-cell { text-align: center; padding: 4pt 3pt; border-radius: 3pt; background: #f4f3f9; color: #6b697a; }
.sq-cell.on { background: #8a4b06; color: #fff; font-weight: 650; }
.sq-cell.on.fine { background: #19693f; }
.scale { margin-top: 9pt; padding-top: 8pt; border-top: 0.5pt solid #e6e5ee; }
.scale.off { opacity: 0.75; }
.scale-head span { color: #5b596b; margin-left: 6pt; }
.track { position: relative; display: grid; gap: 2pt; height: 6pt; margin: 9pt 0 3pt; }
.track.two { grid-template-columns: 1fr 1fr; }
.zone { background: #e0dfea; border-radius: 2pt; } .zone.on { background: #4f3fd0; }
.mark { position: absolute; top: -4pt; width: 2.6pt; height: 14pt; margin-left: -1.3pt; background: #1c1a2b; border-radius: 1pt; }
.track-legend { display: flex; justify-content: space-between; font-size: 7.5pt; color: #5b596b; margin-bottom: 5pt; }
.track-legend.grid { display: grid; gap: 2pt; text-align: center; }
.track-legend i { display: block; font-style: normal; }
.track-legend .on { color: #1c1a2b; font-weight: 650; }
.notes { margin-top: 8pt; font-size: 8pt; color: #5b596b; }
.sign { margin-top: 5pt; font-size: 8pt; color: #5b596b; }
`

/** The whole report as one HTML page. */
export function reportHtml(sample: SampleDetail, opts: { generatedAt: string; version: string }): string {
  const who: Array<[string, string]> = [
    ['Patient', sample.patientName || 'No name sent'],
    ['Patient ID', sample.patientId || '—'],
    ['Sex', sample.sex || '—'],
    ['Sample ID', sample.sampleId],
    ['Analyser', sample.analyser || sample.instrument || '—'],
    ['Measured', dateTimeOf(sample.measuredAt) || '—'],
    ['Received', dateTimeOf(sample.receivedAt) || '—'],
    ['Reviewed', sample.reviewedAt ? `${sample.reviewedBy}, ${dateTimeOf(sample.reviewedAt)}` : 'Not yet reviewed']
  ]
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(`Haematology report ${sample.sampleId}`)}</title>
<style>${CSS}</style>
</head>
<body>
  <header class="head">
    <div><div class="brand">${STELLAR_MARK}<span>Stellar Axon</span><span class="by">by Stellar Infomatica</span></div><h1>Haematology report</h1></div>
    <span class="level level-${sample.level}">${LEVEL[sample.level]}</span>
  </header>
  <dl class="who">${who.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
  <p class="sign">Generated by Stellar Axon ${esc(opts.version)} on ${esc(dateTimeOf(opts.generatedAt))}. Results are as held in Axon at that time.</p>
  ${findingsHtml(sample)}
  <section><h2>Results</h2>${resultsHtml(sample)}</section>
  ${editsHtml(sample)}
  ${graphsHtml(sample)}
  ${readingHtml(sample.reading)}
</body>
</html>`
}

/** The Stellar Infomatica company mark: four discs, and the star formed in the space between them. */
const STELLAR_MARK =
  `<svg viewBox="0 0 100 100" aria-hidden="true" fill="#1c1a2b"><circle cx="22" cy="22" r="20"/><circle cx="78" cy="22" r="20"/><circle cx="22" cy="78" r="20"/><circle cx="78" cy="78" r="20"/>` +
  `<path d="M50 22A28 28 0 0 0 78 50A28 28 0 0 0 50 78A28 28 0 0 0 22 50A28 28 0 0 0 50 22Z" fill="#8f6bff"/></svg>`

/** The line printed at the foot of every page, in the form Chromium's PDF printer takes. */
export function reportFooter(sample: Pick<SampleDetail, 'sampleId' | 'patientName'>): string {
  const left = [sample.patientName, `Sample ${sample.sampleId}`].filter(Boolean).join(' · ')
  return `<div style="width:100%;padding:0 14mm;display:flex;justify-content:space-between;font:7pt 'Segoe UI',system-ui,sans-serif;color:#5b596b">
    <span>${esc(left)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
  </div>`
}
