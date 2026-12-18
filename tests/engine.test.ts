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
      analysers: [{
        id: 'analyser-1', name: 'EDAN H60', port: await freePort(), enabled: true, sendAck: false,
        targets: [{ id: 't1', name: 'Downstream', host: '127.0.0.1', port: down.port, enabled: true }]
      }],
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
    const s = engine.getSettings()
    await engine.saveSettings({
      ...s,
      analysers: [{ ...s.analysers[0], targets: [{ id: 't2', name: 'Late', host: '127.0.0.1', port, enabled: true }] }]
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

describe('more than one analyser', () => {
  let dir: string
  let engine: Engine
  let synA: Awaited<ReturnType<typeof downstream>>
  let synB: Awaited<ReturnType<typeof downstream>>

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'axon-multi-'))
    synA = await downstream()
    synB = await downstream()
    engine = new Engine(dir, 'test', ':memory:')
    await engine.saveSettings({
      ...engine.getSettings(),
      api: { enabled: false, port: await freePort(), network: false, key: 'k' },
      analysers: [
        { id: 'h60-a', name: 'H60 Ward', port: await freePort(), enabled: true, sendAck: false,
          targets: [{ id: 'syn-a', name: 'Synapse 11001', host: '127.0.0.1', port: synA.port, enabled: true }] },
        { id: 'h60-b', name: 'H60 OPD', port: await freePort(), enabled: true, sendAck: false,
          targets: [{ id: 'syn-b', name: 'Synapse 11003', host: '127.0.0.1', port: synB.port, enabled: true }] }
      ]
    })
    await engine.start()
  })

  afterEach(async () => {
    await engine.stop()
    for (const d of [synA, synB]) {
      d.server.emit('close-all')
      await new Promise<void>((r) => d.server.close(() => r()))
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('listens on each analyser port and sends each one only to its own target', async () => {
    const status = engine.getStatus()
    expect(status.analysers.map((a) => a.listening)).toEqual([true, true])

    await engine.simulate('normal', 'h60-b')
    await until(() => synB.received.length === 1)
    await engine.simulate('critical', 'h60-a')
    await until(() => synA.received.length === 1)
    await new Promise((r) => setTimeout(r, 300))
    expect(synA.received).toHaveLength(1)
    expect(synB.received).toHaveLength(1)

    const all = engine.listSamples({})
    expect(all.map((s) => s.analyser).sort()).toEqual(['H60 OPD', 'H60 Ward'])
    expect(engine.listSamples({ analyser: 'h60-a' })).toHaveLength(1)
    expect(engine.listSamples({ analyser: 'h60-a' })[0].level).toBe('critical')
  })

  it('passes the communication-button check on to its own target without listing it', async () => {
    // Exactly what the H60 sends when its communication button is pressed: a header and nothing else.
    const check = Buffer.from('MSH|^~\\&|H60^8325|EDANLAB|||20261218230538||ORU^R01|126|P|2.4||||2||UTF8\r')
    expect(engine.ingest(check, 'test', undefined, 'h60-b')).toBe(0)
    await until(() => synB.received.length === 1)
    expect(synB.received[0].equals(check)).toBe(true)
    await new Promise((r) => setTimeout(r, 300))
    expect(synA.received).toHaveLength(0)
    expect(engine.listSamples({})).toHaveLength(0)
    expect(engine.getStatus().counts.total).toBe(0)
    expect(engine.getLog().some((l) => l.text.includes('Connection check from H60 OPD passed on to Synapse 11003'))).toBe(true)
  })

  it('resends a corrected result only to the analyser it came from', async () => {
    await engine.simulate('critical', 'h60-a')
    await until(() => synA.received.length === 1)
    const [s] = engine.listSamples({ analyser: 'h60-a' })
    await until(() => engine.getSample(s.id)!.delivery === 'forwarded')
    engine.editResult(s.id, 'PLT', '75', 'Dr Rao', 'Smear count')
    engine.resend(s.id, 'Dr Rao')
    await until(() => synA.received.length === 2)
    await new Promise((r) => setTimeout(r, 300))
    expect(synB.received).toHaveLength(0)
  })

  it('stops listening for a removed analyser and frees its port', async () => {
    const before = engine.getSettings()
    const goneport = before.analysers[1].port
    await engine.saveSettings({ ...before, analysers: [before.analysers[0]] })
    expect(engine.getStatus().analysers).toHaveLength(1)
    const probe = createServer()
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject)
      probe.listen(goneport, '0.0.0.0', () => resolve())
    })
    await new Promise<void>((r) => probe.close(() => r()))
  })

  it('refuses two analysers on one port, and keeps the settings it had', async () => {
    const before = engine.getSettings()
    const clash = { ...before, analysers: [before.analysers[0], { ...before.analysers[1], port: before.analysers[0].port }] }
    await expect(engine.saveSettings(clash)).rejects.toThrow(/both use port/)
    expect(engine.getSettings().analysers[1].port).toBe(before.analysers[1].port)
  })
})

describe('settings from before more than one analyser', () => {
  it('become the first analyser, and earlier results belong to it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'axon-migrate-'))
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({
      inbound: { port: 11000, sendAck: true },
      targets: [{ id: 'target-1', name: 'Stellar Synapse', host: '192.168.1.10', port: 11001, enabled: true }],
      hold: { critical: false, abnormal: false },
      api: { enabled: false, port: 8765, network: false, key: 'k' },
      reviewer: 'Tech'
    }))
    const engine = new Engine(dir, 'test', ':memory:')
    const [a, ...rest] = engine.getSettings().analysers
    expect(rest).toHaveLength(0)
    expect(a).toMatchObject({ id: 'analyser-1', name: 'EDAN H60', port: 11000, sendAck: true, enabled: true })
    expect(a.targets).toEqual([{ id: 'target-1', name: 'Stellar Synapse', host: '192.168.1.10', port: 11001, enabled: true }])
    expect(engine.getSettings().reviewer).toBe('Tech')
    await engine.stop()
    rmSync(dir, { recursive: true, force: true })
  })
})
