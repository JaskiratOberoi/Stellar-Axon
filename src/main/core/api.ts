import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { SampleFilter } from '../../shared/types'
import type { Store } from './store'

/**
 * Read-only HTTP API over the processed data, for software that would rather
 * pull JSON than receive analyser messages.
 *
 *   GET /api/v1/health                          (no key needed)
 *   GET /api/v1/samples?view=&search=&limit=    worklist summaries
 *   GET /api/v1/samples/{id}                    one sample: values, flags, alerts, edits, graphs
 *   GET /api/v1/samples/by-sample-id/{barcode}  every run recorded for a barcode
 *
 * Send the key as `X-Axon-Key: <key>` or `Authorization: Bearer <key>`.
 */
export class ApiServer {
  private server: Server | null = null
  listening = false
  port = 0
  error = ''

  constructor(
    private store: Store,
    private key: () => string,
    private version: string,
    private onLog: (kind: 'info' | 'warn' | 'error', text: string) => void
  ) {}

  start(port: number, network: boolean): Promise<void> {
    this.port = port
    return new Promise((resolve) => {
      const server = createServer((req, res) => this.handle(req, res))
      server.on('error', (err: NodeJS.ErrnoException) => {
        this.listening = false
        this.error = err.code === 'EADDRINUSE' ? `Port ${port} is already in use by another program` : err.message
        this.onLog('error', `API: ${this.error}`)
        resolve()
      })
      server.listen(port, network ? '0.0.0.0' : '127.0.0.1', () => {
        this.listening = true
        this.error = ''
        this.onLog('info', `API listening on port ${port} (${network ? 'network' : 'this PC only'})`)
        resolve()
      })
      this.server = server
    })
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.listening = false
      if (!this.server) return resolve()
      this.server.close(() => resolve())
      this.server.closeAllConnections()
      this.server = null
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
