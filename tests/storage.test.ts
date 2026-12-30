import { reactive } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialState } from '../src/services/lottery'
import { loadState, saveState } from '../src/services/storage'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('state persistence', () => {
  it('migrates legacy state that has no draw plan', async () => {
    const saved = createInitialState() as unknown as Record<string, unknown>
    delete saved.employeeDrawPlan
    delete saved.employeeCurrentDrawId
    vi.stubGlobal('window', {
      lottery: { loadState: vi.fn(async () => saved) },
    })

    const loaded = await loadState()
    expect(loaded.employeeDrawPlan.length).toBeGreaterThan(0)
    expect(loaded.employeeCurrentDrawId).toBe(loaded.employeeDrawPlan[0].id)
  })

  it('repairs a stale employee pointer when loading old state', async () => {
    const saved = createInitialState()
    const [special, first, second, third] = saved.config.prizeLevels
    saved.config.prizeLevels = [third, second, first, special]
    saved.employeeCurrentLevelId = 'special'
    vi.stubGlobal('window', {
      lottery: { loadState: vi.fn(async () => saved) },
    })

    const loaded = await loadState()
    expect(loaded.employeeCurrentLevelId).toBe('level-third')
    expect(loaded.employeeCurrentRound).toBe(1)
  })

  it('sends a cloneable state instead of the Vue proxy', async () => {
    const nativeSave = vi.fn(async () => ({ savedAt: new Date().toISOString() }))
    vi.stubGlobal('window', { lottery: { saveState: nativeSave } })

    const state = reactive(createInitialState())
    state.config.companyName = '持久化测试公司'
    state.config.prizeLevels[0].rounds = 7

    await saveState(state)

    const saved = nativeSave.mock.calls[0][0]
    expect(() => structuredClone(saved)).not.toThrow()
    expect(saved.config.companyName).toBe('持久化测试公司')
    expect(saved.config.prizeLevels[0].rounds).toBe(7)
    expect(saved.lastSavedAt).toBeTypeOf('string')
  })
})
