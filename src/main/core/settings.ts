import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Analyser, Settings, Target } from '../../shared/types'

/** The id an existing single-analyser setup becomes, and that its earlier results belong to. */
export const FIRST_ANALYSER_ID = 'analyser-1'

export function defaultSettings(): Settings {
  return {
    // 8999 rather than the H60 driver's usual 7999, so Axon and Stellar Synapse
    // can run on the same PC: analyser -> Axon:8999 -> Synapse:7999.
    analysers: [{ id: FIRST_ANALYSER_ID, name: 'EDAN H60', port: 8999, enabled: true, sendAck: false, targets: [] }],
    hold: { critical: false, abnormal: false },
    api: { enabled: true, port: 8765, network: false, key: randomBytes(24).toString('hex') },
    reviewer: ''
  }
}

const port = (v: unknown, fallback: number): number => {
  const n = Math.trunc(Number(v))
  return n >= 1 && n <= 65535 ? n : fallback
}

type Loose = Record<string, unknown> & {
  analysers?: unknown
  inbound?: { port?: unknown; sendAck?: unknown }
  targets?: unknown
  hold?: Partial<Settings['hold']>
  api?: Partial<Settings['api']>
  reviewer?: unknown
}

function targetsOf(list: unknown, taken: Set<string>): Target[] {
  if (!Array.isArray(list)) return []
  return list
    .map((raw, idx) => {
      const t = (raw ?? {}) as Partial<Target>
      // Target ids name delivery queues, so they must be unique across every analyser.
      let id = String(t.id || '')
      while (!id || taken.has(id)) id = `target-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
      taken.add(id)
      return {
        id,
        name: String(t.name || '').trim() || `Target ${idx + 1}`,
        host: String(t.host || '').trim(),
        port: port(t.port, 7999),
        enabled: t.enabled !== false
      }
    })
    .filter((t) => t.host)
}

/** Coerce anything (a file from disk, a form from the UI) into valid settings. */
export function sanitize(input: unknown, base: Settings = defaultSettings()): Settings {
  const i = (input ?? {}) as Loose
  const takenTargets = new Set<string>()
  const takenAnalysers = new Set<string>()
  let analysers: Analyser[]
  if (Array.isArray(i.analysers)) {
    analysers = i.analysers.map((raw, idx) => {
      const a = (raw ?? {}) as Partial<Analyser>
      let id = String(a.id || '')
      while (!id || takenAnalysers.has(id)) id = `analyser-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
      takenAnalysers.add(id)
      return {
        id,
        name: String(a.name || '').trim() || `Analyser ${idx + 1}`,
        port: port(a.port, 8999),
        enabled: a.enabled !== false,
        sendAck: !!a.sendAck,
        targets: targetsOf(a.targets, takenTargets)
      }
    })
  } else if (i.inbound || i.targets) {
    // Settings from before Axon took more than one analyser: one port, one list of targets.
    // They become the first analyser, which the results already stored belong to.
    const first = base.analysers[0]
    analysers = [{
      id: first?.id ?? FIRST_ANALYSER_ID,
      name: first?.name ?? 'EDAN H60',
      port: port(i.inbound?.port, first?.port ?? 8999),
      enabled: true,
      sendAck: !!(i.inbound?.sendAck ?? first?.sendAck),
      targets: i.targets !== undefined ? targetsOf(i.targets, takenTargets) : first?.targets ?? []
    }]
  } else {
    analysers = structuredClone(base.analysers)
  }
  return {
    analysers,
    hold: {
      critical: !!(i.hold?.critical ?? base.hold.critical),
      abnormal: !!(i.hold?.abnormal ?? base.hold.abnormal)
    },
    api: {
      enabled: !!(i.api?.enabled ?? base.api.enabled),
      port: port(i.api?.port, base.api.port),
      network: !!(i.api?.network ?? base.api.network),
      key: String(i.api?.key || base.api.key)
    },
    reviewer: String(i.reviewer ?? base.reviewer).trim()
  }
}

/**
 * Problems that would stop a setup working, in words for the person saving it. Two
 * analysers on one port would leave the second unable to listen; the API on an
 * analyser's port likewise. Empty when there are none.
 */
export function problemsWith(s: Settings): string[] {
  const out: string[] = []
  const byPort = new Map<number, string[]>()
  for (const a of s.analysers.filter((x) => x.enabled)) byPort.set(a.port, [...(byPort.get(a.port) ?? []), a.name])
  for (const [p, names] of byPort) {
    if (names.length > 1) out.push(`${names.join(' and ')} both use port ${p}. Give each analyser a port of its own.`)
    if (s.api.enabled && p === s.api.port) out.push(`${names[0]} uses port ${p}, which the API also uses.`)
  }
  for (const a of s.analysers) {
    for (const t of a.targets) {
      const local = /^(127\.0\.0\.1|localhost|::1)$/i.test(t.host)
      if (local && byPort.has(t.port)) out.push(`${a.name} would send to ${t.host}:${t.port}, which is Axon's own analyser port.`)
    }
  }
  return out
}

export class SettingsFile {
  private path: string
  private current: Settings

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true })
    this.path = join(dataDir, 'settings.json')
    let loaded: unknown = undefined
    if (existsSync(this.path)) {
      try {
        loaded = JSON.parse(readFileSync(this.path, 'utf8'))
      } catch {
        // Keep the unreadable file for inspection rather than overwriting it silently.
        renameSync(this.path, `${this.path}.corrupt-${Date.now()}`)
      }
    }
    this.current = sanitize(loaded)
    this.write()
  }

  get(): Settings {
    return structuredClone(this.current)
  }

  /** Check what saving would store, without storing it. */
  preview(next: unknown): Settings {
    return sanitize(next, this.current)
  }

  save(next: unknown): Settings {
    this.current = sanitize(next, this.current)
    this.write()
    return this.get()
  }

  private write(): void {
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, JSON.stringify(this.current, null, 2), 'utf8')
    renameSync(tmp, this.path)
  }
}
