import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildH60Message } from '../src/main/core/edanH60'
import { Engine } from '../src/main/core/engine'
import { MllpDecoder } from '../src/main/core/hl7'

const NORMAL = { WBC: 6.8, 'NEU#': 4.05, 'LYM#': 2.04, HGB: 142, HCT: 42.6, MCV: 88.4, MCHC: 333, RDW_CV: 12.9, PLT: 268 }
const CRITICAL = { ...NORMAL, WBC: 0.9, 'NEU#': 0.3, PLT: 60 }
const ABNORMAL = { ...NORMAL, HGB: 104 }

/** Stand-in for the interfacing software: collects every message it is sent. */
function downstream(): Promise<{ server: Server; port: number; received: Buffer[] }> {
  return new Promise((resolve) => {
    const received: Buffer[] = []
    const server = createServer((socket) => {
      const d = new MllpDecoder()
      socket.on('data', (c: Buffer) => received.push(...d.push(c)))
      socket.on('error', () => {})
      server.once('close-all', () => socket.destroy())
    })
    server.setMaxListeners(50)
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port, received }))
  })
}

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })

async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 50))
  }
}

describe('engine end to end', () => {
  let dir: string
  let engine: Engine
  let down: Awaited<ReturnType<typeof downstream>>
  let apiPort: number

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'axon-test-'))
    down = await downstream()
    apiPort = await freePort()
    engine = new Engine(dir, 'test', ':memory:')
    await engine.saveSettings({
      inbound: { port: await freePort(), sendAck: false },
      targets: [{ id: 't1', name: 'Downstream', host: '127.0.0.1', port: down.port, enabled: true }],
      hold: { critical: false, abnormal: false },
      api: { enabled: true, port: apiPort, network: false, key: 'secret-key' },
      reviewer: ''
    })
    await engine.start()
  })

  afterEach(async () => {
    await engine.stop()
    down.server.emit('close-all')
    await new Promise<void>((r) => down.server.close(() => r()))
    rmSync(dir, { recursive: true, force: true })
  })

  it('forwards an unedited result byte-for-byte, even when critical', async () => {
    const msg = buildH60Message({ sampleId: 'BC10001', values: CRITICAL })
    const id = engine.ingest(msg, 'test')
    await until(() => down.received.length === 1)
    expect(down.received[0].equals(msg)).toBe(true)
    await until(() => engine.getSample(id)!.delivery === 'forwarded')
    const s = engine.getSample(id)!
    expect(s.level).toBe('critical')
    expect(s.alerts[0].severity).toBe('critical')
    expect(s.deliveries[0]).toMatchObject({ status: 'sent', kind: 'original' })
  })

  it('receives over the real analyser socket via the simulator', async () => {
    await engine.simulate('dengue')
    await until(() => down.received.length === 1)
    const [s] = engine.listSamples({})
    expect(s.level).toBe('abnormal')
    expect(engine.getSample(s.id)!.alerts.map((a) => a.ruleId)).toContain('reactive-dengue')
  })

  it('holds critical results when asked, and releases them with edits applied', async () => {
    await engine.saveSettings({ ...engine.getSettings(), hold: { critical: true, abnormal: false } })
    const critical = engine.ingest(buildH60Message({ sampleId: 'BC1', values: CRITICAL }), 'test')
    const abnormal = engine.ingest(buildH60Message({ sampleId: 'BC2', values: ABNORMAL }), 'test')
    await until(() => down.received.length === 1)
    expect(engine.getSample(critical)!.delivery).toBe('held')
    expect(engine.getSample(abnormal)!.level).toBe('abnormal')
    expect(down.received[0].toString()).toContain('|BC2|')

    engine.editResult(critical, 'PLT', '75', 'Dr Rao', 'Smear count, clumps seen')
    engine.release(critical, 'Dr Rao')
    await until(() => down.received.length === 2)
    expect(down.received[1].toString()).toContain('|PLT|75|')
    const s = engine.getSample(critical)!
    expect(s.reviewedBy).toBe('Dr Rao')
    expect(s.deliveries[0].kind).toBe('edited')
    expect(s.edits[0]).toMatchObject({ code: 'PLT', oldValue: '60', newValue: '75', user: 'Dr Rao' })
    expect(s.observations.find((o) => o.code === 'PLT')).toMatchObject({ originalValue: '60', value: '75', edited: true })
  })

  it('holds abnormal and critical results when "hold abnormal" is on, but not normal ones', async () => {
    await engine.saveSettings({ ...engine.getSettings(), hold: { critical: false, abnormal: true } })
    const a = engine.ingest(buildH60Message({ sampleId: 'A', values: ABNORMAL }), 'test')
    const c = engine.ingest(buildH60Message({ sampleId: 'C', values: CRITICAL }), 'test')
    engine.ingest(buildH60Message({ sampleId: 'N', values: NORMAL }), 'test')
    await until(() => down.received.length === 1)
    expect(engine.getSample(a)!.delivery).toBe('held')
    expect(engine.getSample(c)!.delivery).toBe('held')
    expect(engine.getStatus().counts.held).toBe(2)
  })

  it('marks an edit after forwarding as needing a resend, and re-assesses the sample', async () => {
    const id = engine.ingest(buildH60Message({ sampleId: 'BC3', values: CRITICAL }), 'test')
    await until(() => engine.getSample(id)!.delivery === 'forwarded')
    const edited = engine.editResult(id, 'NEU#', '1.6', 'Tech A', 'Manual differential')
    expect(edited.resendNeeded).toBe(true)
    expect(edited.alerts.map((a) => a.ruleId)).not.toContain('anc-critical')
    engine.resend(id, 'Tech A')
    await until(() => down.received.length === 2)
    expect(down.received[1].toString()).toContain('|NEU#|1.6|')
    expect(engine.getSample(id)!.resendNeeded).toBe(false)
  })

  it('refuses edits without a name, a reason or a number', () => {
    const id = engine.ingest(buildH60Message({ sampleId: 'BC4', values: NORMAL }), 'test')
    expect(() => engine.editResult(id, 'PLT', '250', '', 'x')).toThrow(/name/)
    expect(() => engine.editResult(id, 'PLT', '250', 'A', '')).toThrow(/reason/)
    expect(() => engine.editResult(id, 'PLT', 'abc', 'A', 'x')).toThrow(/number/)
  })

  it('keeps results queued while the target is down and sends them when it comes back', async () => {
    const port = await freePort()
    await engine.saveSettings({
      ...engine.getSettings(),
      targets: [{ id: 't2', name: 'Late', host: '127.0.0.1', port, enabled: true }]
    })
    const id = engine.ingest(buildH60Message({ sampleId: 'BC5', values: NORMAL }), 'test')
    await new Promise((r) => setTimeout(r, 300))
    expect(engine.getSample(id)!.delivery).toBe('pending')
    const received: Buffer[] = []
    const late = createServer((socket) => {
      const d = new MllpDecoder()
      socket.on('data', (c: Buffer) => received.push(...d.push(c)))
      socket.on('error', () => {})
      late.once('close-all', () => socket.destroy())
    })
    await new Promise<void>((r) => late.listen(port, '127.0.0.1', () => r()))
    await until(() => received.length === 1)
    await until(() => engine.getSample(id)!.delivery === 'forwarded')
    late.emit('close-all')
    await new Promise<void>((r) => late.close(() => r()))
  })

  it('serves the API only with the key', async () => {
    const id = engine.ingest(buildH60Message({ sampleId: 'BC6', values: CRITICAL }), 'test')
    const base = `http://127.0.0.1:${apiPort}/api/v1`
    expect((await fetch(`${base}/health`)).status).toBe(200)
    expect((await fetch(`${base}/samples`)).status).toBe(401)
    expect((await fetch(`${base}/samples`, { headers: { 'X-Axon-Key': 'wrong-key!' } })).status).toBe(401)
    const json = async (path: string, headers: Record<string, string>): Promise<any> =>
      (await fetch(`${base}${path}`, { headers })).json()
    const list = await json('/samples?view=critical', { 'X-Axon-Key': 'secret-key' })
    expect(list.samples).toHaveLength(1)
    const one = await json(`/samples/${id}`, { Authorization: 'Bearer secret-key' })
    expect(one.sampleId).toBe('BC6')
    expect(one.alerts.length).toBeGreaterThan(0)
    const by = await json('/samples/by-sample-id/BC6', { 'X-Axon-Key': 'secret-key' })
    expect(by.samples[0].id).toBe(id)
  })
})
