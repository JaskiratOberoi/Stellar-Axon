import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Settings, Target } from '../../shared/types'

export function defaultSettings(): Settings {
  return {
    // 8999 rather than the H60 driver's usual 7999, so Axon and Stellar Synapse
    // can run on the same PC: analyser -> Axon:8999 -> Synapse:7999.
    inbound: { port: 8999, sendAck: false },
    targets: [],
    hold: { critical: false, abnormal: false },
    api: { enabled: true, port: 8765, network: false, key: randomBytes(24).toString('hex') },
    reviewer: ''
  }
}

const port = (v: unknown, fallback: number): number => {
  const n = Math.trunc(Number(v))
  return n >= 1 && n <= 65535 ? n : fallback
}

/** Coerce anything (a file from disk, a form from the UI) into valid settings. */
export function sanitize(input: unknown, base: Settings = defaultSettings()): Settings {
  const i = (input ?? {}) as Partial<Settings>
  const targets: Target[] = Array.isArray(i.targets)
    ? i.targets
        .map((t, idx) => ({
          id: String(t?.id || `target-${Date.now()}-${idx}`),
          name: String(t?.name || '').trim() || `Target ${idx + 1}`,
          host: String(t?.host || '').trim(),
          port: port(t?.port, 7999),
          enabled: t?.enabled !== false
        }))
        .filter((t) => t.host)
    : base.targets
  return {
    inbound: { port: port(i.inbound?.port, base.inbound.port), sendAck: !!(i.inbound?.sendAck ?? base.inbound.sendAck) },
    targets,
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
