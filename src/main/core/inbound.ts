import { createServer, type Server, type Socket } from 'node:net'
import { MllpDecoder, buildAck, mllpFrame, parseSegments } from './hl7'

export interface InboundEvents {
  onMessage(body: Buffer, from: string): void
  onLog(kind: 'info' | 'warn' | 'error', text: string): void
  onChange(): void
}

/** How long to wait before trying the analyser port again after it could not be opened. */
export const LISTEN_RETRY_MS = 15_000

/**
 * The side of Axon the analyser talks to. Axon plays the LIS: it listens, the
 * analyser connects as a TCP client and uploads HL7 over MLLP.
 *
 * Axon runs unattended, so a port that cannot be opened (another program still
 * holding it just after boot, say) is retried until it can, never given up on.
 * There is only ever one server: opening again closes the old one first.
 */
export class Inbound {
  private server: Server | null = null
  private sockets = new Set<Socket>()
  private retry: NodeJS.Timeout | null = null
  private wanted = false
  port = 0
  listening = false
  error = ''

  constructor(private events: InboundEvents, private sendAck: () => boolean, private retryMs = LISTEN_RETRY_MS) {}

  analysers(): string[] {
    return [...this.sockets].map((s) => s.remoteAddress?.replace(/^::ffff:/, '') || 'unknown')
  }

  async start(port: number): Promise<void> {
    await this.stop()
    this.wanted = true
    this.port = port
    await this.listen()
  }

  private listen(): Promise<void> {
    const port = this.port
    return new Promise((resolve) => {
      const server = createServer((socket) => this.accept(socket))
      this.server = server
      server.on('error', (err: NodeJS.ErrnoException) => {
        const message = err.code === 'EADDRINUSE' ? `Port ${port} is already in use by another program` : err.message
        // Retries repeat the same failure; record it once, not every 15 seconds.
        if (message !== this.error || this.listening) {
          this.events.onLog('error', `Analyser listener: ${message}. Trying again every ${Math.round(this.retryMs / 1000)} s.`)
        }
        this.listening = false
        this.error = message
        this.events.onChange()
        if (this.server === server) this.server = null
        server.close()
        this.scheduleRetry()
        resolve()
      })
      server.listen(port, '0.0.0.0', () => {
        if (this.server !== server) {
          server.close()
          return resolve()
        }
        this.listening = true
        this.error = ''
        this.events.onLog('info', `Listening for the analyser on port ${port}`)
        this.events.onChange()
        resolve()
      })
    })
  }

  private scheduleRetry(): void {
    if (!this.wanted || this.retry) return
    this.retry = setTimeout(() => {
      this.retry = null
      if (this.wanted && !this.server) void this.listen()
    }, this.retryMs)
    this.retry.unref?.()
  }

  private accept(socket: Socket): void {
    const from = socket.remoteAddress?.replace(/^::ffff:/, '') || 'unknown'
    const decoder = new MllpDecoder()
    this.sockets.add(socket)
    socket.setKeepAlive(true, 30_000)
    this.events.onLog('info', `Analyser connected from ${from}`)
    this.events.onChange()

    socket.on('data', (chunk: Buffer) => {
      for (const body of decoder.push(chunk)) {
        try {
          if (this.sendAck()) {
            const msh = parseSegments(body.toString('utf8')).find((s) => s[0] === 'MSH')
            if (msh) socket.write(mllpFrame(buildAck(msh)))
          }
          this.events.onMessage(body, from)
        } catch (e) {
          this.events.onLog('error', `Could not process a message from ${from}: ${(e as Error).message}`)
        }
      }
    })
    socket.on('error', (e) => this.events.onLog('warn', `Analyser connection error (${from}): ${e.message}`))
    socket.on('close', () => {
      if (!this.sockets.delete(socket)) return
      this.events.onLog('info', `Analyser disconnected (${from})`)
      this.events.onChange()
    })
  }

  stop(): Promise<void> {
    this.wanted = false
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const sockets = [...this.sockets]
    this.sockets.clear()
    for (const s of sockets) s.destroy()
    this.listening = false
    const server = this.server
    this.server = null
    if (!server) return Promise.resolve()
    return new Promise((resolve) => server.close(() => resolve()))
  }
}
