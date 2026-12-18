import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { SampleFilter } from '../../shared/types'
import type { Store } from './store'

/**
 * Read-only HTTP API over the processed data, for software that would rather
 * pull JSON than receive analyser messages.
 *
 *   GET /api/v1/health                          (no key needed)
 *   GET /api/v1/samples?view=&search=&analyser=&limit=    worklist summaries (analyser = its id)
 *   GET /api/v1/samples/{id}                    one sample: values, flags, alerts, edits, graphs
 *   GET /api/v1/samples/by-sample-id/{barcode}  every run recorded for a barcode
 *
 * Send the key as `X-Axon-Key: <key>` or `Authorization: Bearer <key>`.
 */
export class ApiServer {
  private server: Server | null = null
  private retry: NodeJS.Timeout | null = null
  private wanted = false
  private network = false
  listening = false
  port = 0
  error = ''

  constructor(
    private store: Store,
    private key: () => string,
    private version: string,
    private onLog: (kind: 'info' | 'warn' | 'error', text: string) => void,
    private retryMs = 15_000
  ) {}

  /** Open the API, closing any earlier server first; a busy port is retried until it frees. */
  async start(port: number, network: boolean): Promise<void> {
    await this.stop()
    this.wanted = true
    this.port = port
    this.network = network
    await this.listen()
  }

  private listen(): Promise<void> {
    const { port, network } = this
    return new Promise((resolve) => {
      const server = createServer((req, res) => this.handle(req, res))
      // A client that opens a connection and goes quiet must not hold it for ever.
      server.requestTimeout = 30_000
      server.headersTimeout = 15_000
      server.keepAliveTimeout = 5_000
      this.server = server
      server.on('error', (err: NodeJS.ErrnoException) => {
        const message = err.code === 'EADDRINUSE' ? `Port ${port} is already in use by another program` : err.message
        if (message !== this.error || this.listening) this.onLog('error', `API: ${message}. Trying again every ${Math.round(this.retryMs / 1000)} s.`)
        this.listening = false
        this.error = message
        if (this.server === server) this.server = null
        server.close()
        if (this.wanted && !this.retry) {
          this.retry = setTimeout(() => {
            this.retry = null
            if (this.wanted && !this.server) void this.listen()
          }, this.retryMs)
          this.retry.unref?.()
        }
        resolve()
      })
      server.listen(port, network ? '0.0.0.0' : '127.0.0.1', () => {
        if (this.server !== server) {
          server.close()
          return resolve()
        }
        this.listening = true
        this.error = ''
        this.onLog('info', `API listening on port ${port} (${network ? 'network' : 'this PC only'})`)
        resolve()
      })
    })
  }

  stop(): Promise<void> {
    this.wanted = false
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.listening = false
    const server = this.server
    this.server = null
    if (!server) return Promise.resolve()
    return new Promise((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  private authorised(req: IncomingMessage): boolean {
    const header = req.headers['x-axon-key']
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1]
    const given = Buffer.from(String((Array.isArray(header) ? header[0] : header) || bearer || ''))
    const expected = Buffer.from(this.key())
    return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected)
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    try {
      const url = new URL(req.url || '/', 'http://axon')
      const path = url.pathname.replace(/\/+$/, '')
      if (req.method !== 'GET') return send(405, { error: 'Only GET is supported' })
      if (path === '/api/v1/health') return send(200, { ok: true, name: 'Stellar Axon', version: this.version })
      if (!this.authorised(req)) return send(401, { error: 'Missing or wrong API key' })

      if (path === '/api/v1/samples') {
        const filter: SampleFilter = {
          view: (url.searchParams.get('view') as SampleFilter['view']) || 'all',
          search: url.searchParams.get('search') || '',
          analyser: url.searchParams.get('analyser') || undefined,
          limit: Number(url.searchParams.get('limit')) || 100
        }
        return send(200, { samples: this.store.list(filter) })
      }
      const byBarcode = /^\/api\/v1\/samples\/by-sample-id\/(.+)$/.exec(path)
      if (byBarcode) {
        const ids = this.store.findBySampleId(decodeURIComponent(byBarcode[1]))
        return send(200, { samples: ids.map((id) => this.store.get(id)) })
      }
      const one = /^\/api\/v1\/samples\/(\d+)$/.exec(path)
      if (one) {
        const sample = this.store.get(Number(one[1]))
        return sample ? send(200, sample) : send(404, { error: 'No such sample' })
      }
      return send(404, { error: 'Not found' })
    } catch (e) {
      send(500, { error: (e as Error).message })
    }
  }
}
