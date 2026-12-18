import { contextBridge, ipcRenderer } from 'electron'
import type { AxonApi } from '../shared/types'

const call = <T>(method: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke('axon', method, args) as Promise<T>

const api: AxonApi = {
  listSamples: (filter) => call('listSamples', filter),
  getSample: (id) => call('getSample', id),
  editResult: (id, code, newValue, user, reason) => call('editResult', id, code, newValue, user, reason),
  markReviewed: (id, user) => call('markReviewed', id, user),
  release: (id, user) => call('release', id, user),
  resend: (id, user) => call('resend', id, user),
  getSettings: () => call('getSettings'),
  saveSettings: (settings) => call('saveSettings', settings),
  getStatus: () => call('getStatus'),
  getLog: () => call('getLog'),
  getAddresses: () => call('getAddresses'),
  simulate: (kind, analyserId) => call('simulate', kind, analyserId),
  seedShowcase: () => call('seedShowcase'),
  exportReport: (id) => call('exportReport', id),
  onChanged: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on('axon:changed', listener)
    return () => ipcRenderer.removeListener('axon:changed', listener)
  }
}

contextBridge.exposeInMainWorld('axon', api)
