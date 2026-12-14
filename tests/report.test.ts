import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/main/core/engine'
import { reportFileName, reportFooter, reportHtml } from '../src/main/core/report'
import type { SampleDetail } from '../src/shared/types'

const OPTS = { generatedAt: '2026-01-05T10:00:00.000Z', version: 'test' }

describe('printable report', () => {
  let dir = ''
  let engine: Engine
  let samples: SampleDetail[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'axon-report-'))
    engine = new Engine(dir, 'test', ':memory:')
    engine.seedShowcase()
    samples = engine.listSamples({}).map((s) => engine.getSample(s.id)!)
  })

  afterEach(async () => {
    await engine.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  it('carries every result, every graph and the reading for each sample', () => {
    for (const s of samples) {
      const html = reportHtml(s, OPTS)
      expect(html).toContain('<h2>Results</h2>')
      expect(html).toContain('<h2>Graphs</h2>')
      expect(html).toContain('<h2>Reading analysis</h2>')
      expect(html.match(/<td class="code">/g)?.length).toBe(s.observations.length + s.edits.length)
      expect(html.match(/<figure>/g)?.length ?? 0).toBe(s.graphs.length)
      for (const a of s.alerts) expect(html).toContain(`sev-${a.severity}`)
      if (s.reading) {
        expect(html).toContain('not a diagnosis')
        expect(html.match(/sq-cell on/g)?.length).toBe([s.reading.red.grid, s.reading.white.grid].filter(Boolean).length)
      }
    }
  })

  it('shows a changed value with the analyser\'s original and who changed it', () => {
    const s = samples[0]
    const o = s.observations.find((x) => x.numeric !== null)!
    const edited = engine.editResult(s.id, o.code, '12.3', 'Dr Rao', 'Manual count')
    const html = reportHtml(edited, OPTS)
    expect(html).toContain('Values changed in review')
    expect(html).toContain('Dr Rao')
    expect(html).toContain('Manual count')
    expect(html).toContain('12.3<sup>*</sup>')
  })

  it('runs no scripts and escapes whatever the analyser sent', () => {
    const s: SampleDetail = {
      ...samples[0],
      patientName: '<script>alert(1)</script>',
      analyserMessages: ['<img src=x onerror=alert(1)>'],
      graphs: [{ id: 1, code: 'X', name: 'Bad', mime: 'text/html', dataUrl: 'javascript:alert(1)' }, ...samples[0].graphs]
    }
    const html = reportHtml(s, OPTS)
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(reportFooter(s)).not.toContain('<script')
  })

  it('says so when there are no graphs or no reading', () => {
    const html = reportHtml({ ...samples[0], graphs: [], reading: null }, OPTS)
    expect(html).toContain('no histograms or scattergrams')
    expect(html).toContain('cannot be read as a pattern')
  })

  it('names the file safely', () => {
    expect(reportFileName({ sampleId: 'A/12:3', patientName: 'Asha  Rao' })).toBe('Axon-report-A-12-3-Asha-Rao.pdf')
    expect(reportFileName({ sampleId: '../..', patientName: '' })).toBe('Axon-report-sample.pdf')
  })
})
