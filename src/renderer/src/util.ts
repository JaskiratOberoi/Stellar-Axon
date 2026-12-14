import type { DeliveryState, Level } from '../../shared/types'

export { dateTimeOf, isFlagged, isHigh, isLow, isSuspect, notMeasured, prettyUnit, screenColumns } from '../../shared/format'

export function timeOf(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
  return sameDay ? time : `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ${time}`
}

export const LEVEL_LABEL: Record<Level, string> = { critical: 'Critical', abnormal: 'Abnormal', normal: 'Normal' }

export const DELIVERY_LABEL: Record<DeliveryState, string> = {
  pending: 'Sending',
  held: 'Held for review',
  forwarded: 'Sent',
  failed: 'Send failed',
  none: 'Not sent'
}

/** Strip the IPC wrapper Electron puts around a thrown error. */
export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter((p) => !/^(dr|mr|mrs|ms)\.?$/i.test(p))
  return (parts[0]?.[0] ?? '').concat(parts.length > 1 ? parts[parts.length - 1][0] : '').toUpperCase()
}
