/// <reference types="vite/client" />

import type { AppState } from './types'

interface LotteryApi {
  loadState(): Promise<AppState | null>
  saveState(state: AppState): Promise<{ savedAt: string }>
  exportCsv(payload: { fileName: string; content: string }): Promise<boolean>
  chooseBackground(): Promise<string | null>
  openPresentation(): Promise<void>
  closePresentation(): Promise<void>
  broadcastPlayback(payload: { mode: 'employee' | 'table'; phase: 'idle' | 'spinning' | 'result' | 'summary' }): void
  onPlayback(callback: (payload: { mode: 'employee' | 'table'; phase: 'idle' | 'spinning' | 'result' | 'summary' }) => void): () => void
  onStateUpdated(callback: (state: AppState) => void): () => void
}

declare global {
  interface Window {
    lottery?: LotteryApi
  }
}

export {}
