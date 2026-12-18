import { connect, type Socket } from 'node:net'
import type { Target, TargetStatus } from '../../shared/types'
import { MllpDecoder, mllpFrame } from './hl7'
import type { Store } from './store'

interface Link {
  socket: Socket | null
  connected: boolean
  connecting: boolean
  lastError: string
  busy: boolean
  decoder: MllpDecoder
  replies: string[]
  endpoint: string
  /** Set once the link is replaced or dropped; a connect that lands afterwards is closed at once. */
  dead: boolean
}

/** Replies kept while waiting on an ACK; a target that talks unprompted cannot grow this. */
const MAX_REPLIES = 20

export interface ForwarderEvents {
  onLog(kind: 'info' | 'warn' | 'error', text: string): void
  onChange(): void
}

/**
 * The side of Axon the interfacing software sees. For each target Axon behaves
 * as the analyser does: it connects as a TCP client, keeps the connection open,
 * and uploads each result as an MLLP-framed HL7 message. Unsent results stay
 * queued in the store and are retried until the target accepts them.
 */
export class Forwarder {
  private links = new Map<string, Link>()
  private timer: NodeJS.Timeout | null = null
  /** How long to wait for an optional ACK after each message. */
  ackWaitMs = 250
  private stopped = false

  constructor(private store: Store, private targets: () => Target[], private events: ForwarderEvents) {}

  /** Start the send loop. Calling it again while running changes nothing. */
  start(): void {
    this.stopped = false
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), 3000)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.stopped = true
    for (const l of this.links.values()) this.drop(l)
    this.links.clear()
  }

  /** Close a link's connection and mark it so a connect still in flight is closed too. */
  private drop(l: Link): void {
    l.dead = true
    const socket = l.socket
    l.socket = null
    l.connected = false
    socket?.destroy()
  }

  /**
   * Send a message straight to these targets, outside the result queue: used for the
   * analyser's connection check, which means something only now and is not stored.
   * A target that cannot be reached is logged and skipped, not retried later.
   */
  async passThrough(targets: Target[], body: Buffer, what: string): Promise<void> {
    for (const t of targets) {
      if (!t.enabled || this.stopped) continue
      const l = this.link(t)
      try {
        if (!(await this.open(t, l))) throw new Error(l.lastError || 'Not connected')
        await this.write(l, mllpFrame(body))
        this.events.onLog('info', `${what} passed on to ${t.name} (${l.endpoint})`)
      } catch (e) {
        this.events.onLog('warn', `${what} not passed on to ${t.name} (${l.endpoint}): ${(e as Error).message}`)
      }
    }
  }

  /** Send queued results now rather than waiting for the next cycle. */
  kick(): void {
    void this.tick()
  }

  status(): TargetStatus[] {
    return this.targets().map((t) => {
      const l = this.links.get(t.id)
      return {
        id: t.id, name: t.name,
        connected: !!l?.connected,
        lastError: t.enabled ? l?.lastError ?? '' : 'Disabled',
        pending: this.store.pendingCount(t.id)
      }
    })
  }

  private link(t: Target): Link {
    const endpoint = `${t.host}:${t.port}`
    let l = this.links.get(t.id)
    if (l && l.endpoint !== endpoint) {
      this.drop(l)
      l = undefined
    }
    if (!l) {
      l = { socket: null, connected: false, connecting: false, lastError: '', busy: false, decoder: new MllpDecoder(), replies: [], endpoint, dead: false }
      this.links.set(t.id, l)
    }
    return l
  }

  private open(t: Target, l: Link): Promise<boolean> {
    if (l.connected) return Promise.resolve(true)
    if (l.connecting) return Promise.resolve(false)
    l.connecting = true
    return new Promise((resolve) => {
      const socket = connect({ host: t.host, port: t.port })
      socket.setTimeout(8000)
      const fail = (msg: string): void => {
        if (this.stopped || l.dead) {
          l.connecting = false
          socket.destroy()
          return resolve(false)
        }
        const changed = l.lastError !== msg || l.connected
        l.connected = false
        l.connecting = false
        l.lastError = msg
        l.socket = null
        socket.destroy()
        if (changed) {
          this.events.onLog('warn', `${t.name} (${l.endpoint}): ${msg}`)
          this.events.onChange()
        }
        resolve(false)
      }
      socket.once('connect', () => {
        // Stopped, or the target was edited or switched off while connecting:
        // keeping this socket would leave a second, orphaned connection open.
        if (this.stopped || l.dead) {
          l.connecting = false
          socket.destroy()
          return resolve(false)
        }
        socket.setTimeout(0)
        socket.setKeepAlive(true, 30_000)
        l.socket = socket
        l.connected = true
        l.connecting = false
        l.lastError = ''
        l.decoder = new MllpDecoder()
        this.events.onLog('info', `Connected to ${t.name} (${l.endpoint})`)
        this.events.onChange()
        resolve(true)
      })
      socket.on('data', (chunk: Buffer) => {
        for (const body of l.decoder.push(chunk)) {
          l.replies.push(body.toString('utf8').replace(/\r/g, ' ').trim())
          if (l.replies.length > MAX_REPLIES) l.replies.shift()
        }
      })
      socket.once('timeout', () => fail('Connection timed out'))
      socket.once('error', (e: NodeJS.ErrnoException) =>
        fail(e.code === 'ECONNREFUSED' ? 'Not accepting connections (is it running and listening on this port?)' : e.message))
      socket.once('close', () => {
        if (l.socket === socket) {
          l.connected = false
          l.socket = null
          l.lastError = 'Connection closed by the other side'
          this.events.onLog('warn', `${t.name} closed the connection`)
          this.events.onChange()
        }
      })
    })
  }

  private write(l: Link, frame: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!l.socket || !l.connected) return reject(new Error('Not connected'))
      l.socket.write(frame, (err) => (err ? reject(err) : resolve()))
    })
  }

  private async tick(): Promise<void> {
    if (this.stopped) return
    const wanted = new Set<string>()
    for (const t of this.targets()) {
      if (!t.enabled) continue
      wanted.add(t.id)
      const l = this.link(t)
      if (l.busy) continue
      l.busy = true
      try {
        if (!(await this.open(t, l)) || this.stopped) continue
        for (const d of this.store.pendingDeliveries(t.id)) {
          // The target was edited mid-run; its new link sends the rest, so nothing goes twice.
          if (l.dead) break
          try {
            l.replies = []
            await this.write(l, mllpFrame(d.payload))
            await new Promise((r) => setTimeout(r, this.ackWaitMs))
            if (this.stopped) return
            this.store.deliverySent(d.id, new Date().toISOString(), l.replies.join(' | ').slice(0, 500))
          } catch (e) {
            if (this.stopped) return
            this.store.deliveryFailed(d.id, (e as Error).message)
            this.store.refreshDelivery(d.samplePk)
            this.events.onChange()
            break
          }
          this.store.refreshDelivery(d.samplePk)
          this.events.onChange()
        }
      } finally {
        l.busy = false
      }
    }
    // Drop links to targets that were removed or disabled.
    for (const [id, l] of this.links) {
      if (!wanted.has(id)) {
        this.drop(l)
        this.links.delete(id)
      }
    }
  }
}
