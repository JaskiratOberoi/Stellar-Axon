import { createServer, connect, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Forwarder } from '../src/main/core/forwarder'
import { Inbound } from '../src/main/core/inbound'
import { Store } from '../src/main/core/store'
import type { Target } from '../src/shared/types'

/** What Axon must hold to when it runs for weeks in the background: one of each service, nothing left behind. */

const quiet = { onMessage: () => undefined, onLog: () => undefined, onChange: () => undefined }
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })
}

/** A stand-in for the interfacing software that counts the connections Axon holds open. */
function fakeTarget(): Promise<{ server: Server; port: number; open: Set<Socket> }> {
  return new Promise((resolve) => {
    const open = new Set<Socket>()
    const server = createServer((s) => {
      open.add(s)
      s.on('close', () => open.delete(s))
      s.on('error', () => undefined)
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port, open }))
  })
}

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

describe('analyser listener', () => {
  it('keeps trying a busy port and takes it once it frees', async () => {
    const port = await freePort()
    const squatter = createServer()
    await new Promise<void>((r) => squatter.listen(port, '0.0.0.0', () => r()))
    const inbound = new Inbound(quiet, () => false, 50)
    cleanup.push(() => inbound.stop())

    await inbound.start(port)
    expect(inbound.listening).toBe(false)
    expect(inbound.error).toMatch(/already in use/)

    await new Promise<void>((r) => squatter.close(() => r()))
    await wait(200)
    expect(inbound.listening).toBe(true)
    expect(inbound.error).toBe('')
  })

  it('never runs two servers: starting again replaces the first', async () => {
    const a = await freePort()
    const b = await freePort()
    const inbound = new Inbound(quiet, () => false, 50)
    cleanup.push(() => inbound.stop())
    await inbound.start(a)
    await inbound.start(b)
    expect(inbound.listening).toBe(true)
    // The first port is free again: something else can take it.
    const probe = createServer()
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject)
      probe.listen(a, '0.0.0.0', () => resolve())
    })
    await new Promise<void>((r) => probe.close(() => r()))
  })

  it('stops retrying once stopped', async () => {
    const port = await freePort()
    const squatter = createServer()
    await new Promise<void>((r) => squatter.listen(port, '0.0.0.0', () => r()))
    const inbound = new Inbound(quiet, () => false, 50)
    await inbound.start(port)
    await inbound.stop()
    await new Promise<void>((r) => squatter.close(() => r()))
    await wait(200)
    expect(inbound.listening).toBe(false)
  })

  it('drops analyser connections when stopped', async () => {
    const port = await freePort()
    const inbound = new Inbound(quiet, () => false)
    await inbound.start(port)
    const client = connect({ host: '127.0.0.1', port })
    await new Promise<void>((r) => client.once('connect', () => r()))
    await wait(30)
    expect(inbound.analysers()).toHaveLength(1)
    const closed = new Promise<void>((r) => client.once('close', () => r()))
    client.on('error', () => undefined)
    await inbound.stop()
    await closed
    expect(inbound.analysers()).toHaveLength(0)
  })
})

describe('forwarding to the interfacing software', () => {
  it('holds one connection per target, however often it is started or kicked', async () => {
    const t = await fakeTarget()
    cleanup.push(() => new Promise((r) => t.server.close(r)))
    const store = new Store(':memory:')
    cleanup.push(() => store.close())
    const target: Target = { id: 't1', name: 'Synapse', host: '127.0.0.1', port: t.port, enabled: true } as Target
    const fwd = new Forwarder(store, () => [target], { onLog: () => undefined, onChange: () => undefined })
    cleanup.push(() => fwd.stop())

    fwd.start()
    fwd.start()
    for (let i = 0; i < 10; i++) fwd.kick()
    await wait(150)
    expect(t.open.size).toBe(1)
  })

  it('leaves no connection behind when a target is moved while connecting', async () => {
    const oldT = await fakeTarget()
    const newT = await fakeTarget()
    cleanup.push(() => new Promise((r) => oldT.server.close(r)), () => new Promise((r) => newT.server.close(r)))
    const store = new Store(':memory:')
    cleanup.push(() => store.close())
    let target: Target = { id: 't1', name: 'Synapse', host: '127.0.0.1', port: oldT.port, enabled: true } as Target
    const fwd = new Forwarder(store, () => [target], { onLog: () => undefined, onChange: () => undefined })
    cleanup.push(() => fwd.stop())

    fwd.start() // starts connecting to the old address
    target = { ...target, port: newT.port } // edited before that connect lands
    fwd.kick()
    await wait(200)
    fwd.kick()
    await wait(200)
    expect(oldT.open.size).toBe(0)
    expect(newT.open.size).toBe(1)
  })

  it('closes its connections when stopped', async () => {
    const t = await fakeTarget()
    cleanup.push(() => new Promise((r) => t.server.close(r)))
    const store = new Store(':memory:')
    cleanup.push(() => store.close())
    const target = { id: 't1', name: 'Synapse', host: '127.0.0.1', port: t.port, enabled: true } as Target
    const fwd = new Forwarder(store, () => [target], { onLog: () => undefined, onChange: () => undefined })
    fwd.start()
    await wait(100)
    expect(t.open.size).toBe(1)
    fwd.stop()
    await wait(100)
    expect(t.open.size).toBe(0)
  })
})

describe('store', () => {
  it('can be closed twice', () => {
    const store = new Store(':memory:')
    store.close()
    expect(() => store.close()).not.toThrow()
  })
})
