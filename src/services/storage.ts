import type { AppState } from '../types'
import { createInitialState, synchronizeEmployeeDrawState } from './lottery'
import { cloneState } from './state'

const WEB_STATE_KEY = 'annual-lottery-state-v1'

export async function loadState(): Promise<AppState> {
  const nativeState = await window.lottery?.loadState()
  if (nativeState) {
    synchronizeEmployeeDrawState(nativeState)
    return nativeState
  }
  const webState = localStorage.getItem(WEB_STATE_KEY)
  if (webState) {
    try {
      const state = JSON.parse(webState) as AppState
      synchronizeEmployeeDrawState(state)
      return state
    } catch {
      localStorage.removeItem(WEB_STATE_KEY)
    }
  }
  return createInitialState()
}

export async function saveState(state: AppState): Promise<void> {
  state.lastSavedAt = new Date().toISOString()
  const serializableState = cloneState(state)
  if (window.lottery) {
    await window.lottery.saveState(serializableState)
  } else {
    localStorage.setItem(WEB_STATE_KEY, JSON.stringify(serializableState))
  }
}

export function formatTime(value: string): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

export function downloadTextInBrowser(fileName: string, content: string): void {
  const blob = new Blob([`\ufeff${content}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}
