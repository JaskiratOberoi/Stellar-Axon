import type { AxonApi } from '../../shared/types'

declare global {
  interface Window {
    axon: AxonApi
  }
  const __APP_VERSION__: string
}

export {}
