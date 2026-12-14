import { createServer, type Server, type Socket } from 'node:net'
import { MllpDecoder, buildAck, mllpFrame, parseSegments } from './hl7'

export interface InboundEvents {
  onMessage(body: Buffer, from: string): void
  onLog(kind: 'info' | 'warn' | 'error', text: string): void
  onChange(): void
}

/**
 * The side of Axon the analyser talks to. Axon plays the LIS: it listens, the
 * analyser connects as a TCP client and uploads HL7 over MLLP.
 */
export class Inbound {
  private server: Server | null = null
  private sockets = new Set<Socket>()
  port = 0
  listening = false
  error = ''

  constructor(private events: InboundEvents, private sendAck: () => boolean) {}

  analysers(): string[] {
    return [...this.sockets].map((s) => s.remoteAddress?.replace(/^::ffff:/, '') || 'unknown')
  }

  start(port: number): Promise<void> {
    this.port = port
    return new Promise((resolve) => {
      const server = createServer((socket) => this.accept(socket))
      server.on('error', (err: NodeJS.ErrnoException) => {
        this.listening = false
        this.error = err.code === 'EADDRINUSE' ? `Port ${port} is already in use by another program` : err.message
        this.events.onLog('error', `Analyser listener: ${this.error}`)
        this.events.onChange()
        resolve()
      })
      server.listen(port, '0.0.0.0', () => {
        this.listening = true
        this.error = ''
        this.events.onLog('info', `Listening for the analyser on port ${port}`)
        this.events.onChange()
        resolve()
      })
      this.server = server
    })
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
      this.sockets.delete(socket)
      this.events.onLog('info', `Analyser disconnected (${from})`)
      this.events.onChange()
    })
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      for (const s of this.sockets) s.destroy()
      this.sockets.clear()
      this.listening = false
      if (!this.server) return resolve()
      this.server.close(() => resolve())
      this.server = null
    })
  }
}
