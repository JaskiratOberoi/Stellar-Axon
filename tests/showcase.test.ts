import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Engine } from '../src/main/core/engine'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('showcase seed', () => {
  let dir = ''
  let engine: Engine

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'axon-seed-'))
    engine = new Engine(dir, 'test', ':memory:')
  })

  afterEach(async () => {
    await engine.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  it('adds many samples, with histograms and a scattergram on each', () => {
    const added = engine.seedShowcase()
    expect(added).toBeGreaterThanOrEqual(15)
    const list = engine.listSamples({})
    expect(list.length).toBe(added)
    // Every sample should carry the four BMP graphs the seeder paints.
    for (const s of list.slice(0, 3)) {
      const detail = engine.getSample(s.id)!
      expect(detail.graphs.length).toBe(4)
      for (const g of detail.graphs) {
        expect(g.mime).toBe('image/bmp')
        expect(g.dataUrl.startsWith('data:image/bmp;base64,')).toBe(true)
      }
    }
  })

  it('makes a variety of levels, not just normal', () => {
    engine.seedShowcase()
    const list = engine.listSamples({})
    const levels = new Set(list.map((s) => s.level))
    expect(levels.has('critical')).toBe(true)
    expect(levels.has('abnormal')).toBe(true)
    expect(levels.has('normal')).toBe(true)
  })

  it('spreads measured timestamps over time so the list looks realistic', () => {
    engine.seedShowcase()
    const list = engine.listSamples({})
    const times = list.map((s) => Date.parse(s.measuredAt)).filter((t) => !Number.isNaN(t))
    expect(times.length).toBe(list.length)
    const span = Math.max(...times) - Math.min(...times)
    expect(span).toBeGreaterThan(60 * 60 * 1000) // more than one hour spread
  })
})
