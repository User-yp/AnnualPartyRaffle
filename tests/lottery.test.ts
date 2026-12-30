import { webcrypto } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import type { AppState, Employee } from '../src/types'
import {
  createInitialState,
  currentLevel,
  employeeDrawSequenceError,
  employeePrizeSummary,
  employeePool,
  groupEmployeeWinners,
  insertEmployeePrize,
  performEmployeeDraw,
  performTableDraw,
  resetEmployeePrizeConfiguration,
  resolveEmployeePrizeSummaryId,
  tablePool,
  synchronizeEmployeeDrawState,
  undoLastEmployeeBatch,
  undoLastTable,
} from '../src/services/lottery'
import { decodeCsv, parseEmployeeCsv } from '../src/services/csv'

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
})

function employees(count = 800): Employee[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `employee-${index}`,
    name: `员工${index + 1}`,
    department: `部门${(index % 8) + 1}`,
    employeeNumber: String(10000 + index),
  }))
}

function stateWithEmployees(): AppState {
  const state = createInitialState()
  state.employees = employees()
  state.config.prizeLevels = [
    { id: 'special', name: '特等奖', rounds: 1, winnersPerRound: 1 },
    { id: 'first', name: '一等奖', rounds: 1, winnersPerRound: 3 },
    { id: 'second', name: '二等奖', rounds: 3, winnersPerRound: 5 },
    { id: 'third', name: '三等奖', rounds: 5, winnersPerRound: 10 },
  ]
  state.employeeCurrentLevelId = 'special'
  return state
}

describe('employee lottery', () => {
  it('resets prize configuration while keeping historical winners excluded', () => {
    let state = stateWithEmployees()
    state.config.prizeLevels = [
      { id: 'second', name: '二等奖', rounds: 3, winnersPerRound: 5 },
      { id: 'first', name: '一等奖', rounds: 1, winnersPerRound: 3 },
    ]
    state = performEmployeeDraw(state).state
    state = performEmployeeDraw(state).state
    const historicalIds = state.employeeWinners.map((winner) => winner.id)
    expect(historicalIds).toHaveLength(10)

    state = resetEmployeePrizeConfiguration(state)
    expect(state.config.prizeLevels).toHaveLength(0)
    expect(state.employeeDrawPlan).toHaveLength(0)
    expect(state.employeeWinners).toHaveLength(10)
    expect(state.employeeWinners.every((winner) => winner.archived)).toBe(true)
    expect(employeePool(state)).toHaveLength(790)
    expect(employeeDrawSequenceError(state)).toBeNull()
    expect(groupEmployeeWinners(state)[0].rounds).toHaveLength(2)

    state.config.prizeLevels = [
      { id: 'new-prize', name: '新增特别奖', rounds: 1, winnersPerRound: 3 },
    ]
    synchronizeEmployeeDrawState(state)
    expect(currentLevel(state)?.name).toBe('新增特别奖')
    const redrawn = performEmployeeDraw(state)
    expect(redrawn.winners.every((winner) => !historicalIds.includes(winner.id))).toBe(true)
    expect(redrawn.winners.every((winner) => !winner.archived)).toBe(true)
  })

  it('summarizes all completed rounds of the current prize', () => {
    let state = stateWithEmployees()
    state.config.prizeLevels = [
      { id: 'second', name: '二等奖', rounds: 3, winnersPerRound: 5 },
      { id: 'first', name: '一等奖', rounds: 1, winnersPerRound: 3 },
    ]
    state = performEmployeeDraw(state).state
    state = performEmployeeDraw(state).state

    let summary = employeePrizeSummary(
      state,
      resolveEmployeePrizeSummaryId(state),
    )
    expect(summary.levelName).toBe('二等奖')
    expect(summary.completedRounds).toBe(2)
    expect(summary.rounds).toHaveLength(2)
    expect(summary.rounds.flatMap((round) => round.winners)).toHaveLength(10)
    expect(summary.isComplete).toBe(false)

    state = performEmployeeDraw(state).state
    expect(currentLevel(state)?.name).toBe('一等奖')
    summary = employeePrizeSummary(state, resolveEmployeePrizeSummaryId(state))
    expect(summary.levelName).toBe('二等奖')
    expect(summary.completedRounds).toBe(3)
    expect(summary.isComplete).toBe(true)
    expect(summary.rounds.flatMap((round) => round.winners)).toHaveLength(15)
  })

  it('inserts an override prize before the next unfinished round', () => {
    let state = stateWithEmployees()
    state.config.prizeLevels = [
      { id: 'second', name: '二等奖', rounds: 3, winnersPerRound: 5 },
      { id: 'first', name: '一等奖', rounds: 1, winnersPerRound: 3 },
      { id: 'special', name: '特等奖', rounds: 1, winnersPerRound: 1 },
    ]
    state = performEmployeeDraw(state).state
    state = performEmployeeDraw(state).state
    expect(currentLevel(state)?.name).toBe('二等奖')
    expect(state.employeeCurrentRound).toBe(3)

    state = insertEmployeePrize(state, {
      name: '领导加码奖',
      rounds: 2,
      winnersPerRound: 1,
    })
    expect(currentLevel(state)?.name).toBe('领导加码奖')
    expect(state.employeeCurrentRound).toBe(1)

    const insertedFirst = performEmployeeDraw(state)
    expect(insertedFirst.winners[0].inserted).toBe(true)
    expect(currentLevel(insertedFirst.state)?.name).toBe('领导加码奖')
    expect(insertedFirst.state.employeeCurrentRound).toBe(2)

    const insertedSecond = performEmployeeDraw(insertedFirst.state)
    expect(insertedSecond.winners[0].levelName).toBe('领导加码奖')
    expect(currentLevel(insertedSecond.state)?.name).toBe('二等奖')
    expect(insertedSecond.state.employeeCurrentRound).toBe(3)

    const resumed = performEmployeeDraw(insertedSecond.state)
    expect(resumed.winners.every((winner) => winner.levelName === '二等奖')).toBe(true)
    expect(resumed.winners.every((winner) => winner.round === 3)).toBe(true)
    expect(employeeDrawSequenceError(resumed.state)).toBeNull()
    expect(groupEmployeeWinners(resumed.state).map((group) => group.level.name)).toEqual([
      '二等奖',
      '领导加码奖',
    ])
  })

  it('allows adding a temporary prize after every planned round is complete', () => {
    let state = stateWithEmployees()
    state.config.prizeLevels = [
      { id: 'special', name: '特等奖', rounds: 1, winnersPerRound: 1 },
    ]
    state = performEmployeeDraw(state).state
    expect(currentLevel(state)).toBeUndefined()

    state = insertEmployeePrize(state, {
      name: '临时加码奖',
      rounds: 2,
      winnersPerRound: 1,
    })
    expect(currentLevel(state)?.name).toBe('临时加码奖')
    state = performEmployeeDraw(state).state
    state = performEmployeeDraw(state).state
    expect(currentLevel(state)).toBeUndefined()
    expect(state.employeeWinners.some((winner) => winner.levelName === '临时加码奖')).toBe(true)
  })

  it('can undo and redraw an inserted prize round', () => {
    let state = stateWithEmployees()
    state = insertEmployeePrize(state, {
      name: '临时奖',
      rounds: 1,
      winnersPerRound: 2,
    })
    state = performEmployeeDraw(state).state
    const winnerIds = state.employeeWinners.map((winner) => winner.id)
    state = undoLastEmployeeBatch(state)
    expect(state.employeeWinners).toHaveLength(0)
    expect(currentLevel(state)?.name).toBe('临时奖')
    expect(employeePool(state).map((employee) => employee.id)).toEqual(
      expect.arrayContaining(winnerIds),
    )
  })

  it('rejects an insertion that would leave the final queue short of employees', () => {
    const state = stateWithEmployees()
    expect(() =>
      insertEmployeePrize(state, {
        name: '超员奖',
        rounds: 80,
        winnersPerRound: 10,
      }),
    ).toThrow('只剩')
  })

  it('follows the configured order after levels are reordered', () => {
    const state = stateWithEmployees()
    const [special, first, second, third] = state.config.prizeLevels
    state.config.prizeLevels = [third, second, first, special]
    state.employeeCurrentLevelId = 'special'

    synchronizeEmployeeDrawState(state)
    expect(state.employeeCurrentLevelId).toBe('third')
    expect(state.employeeCurrentRound).toBe(1)

    const firstDraw = performEmployeeDraw(state)
    expect(firstDraw.winners.every((winner) => winner.levelId === 'third')).toBe(true)
    expect(firstDraw.state.employeeCurrentLevelId).toBe('third')
    expect(firstDraw.state.employeeCurrentRound).toBe(2)

    const secondDraw = performEmployeeDraw(firstDraw.state)
    expect(secondDraw.winners.every((winner) => winner.levelId === 'third')).toBe(true)
    expect(secondDraw.state.employeeCurrentRound).toBe(3)
  })

  it('detects a legacy draw made against a stale level pointer', () => {
    const state = stateWithEmployees()
    const [special, first, second, third] = state.config.prizeLevels
    state.config.prizeLevels = [third, second, first, special]
    state.employeeCurrentLevelId = 'special'
    state.employeeWinners.push({
      ...state.employees[0],
      recordId: 'legacy-record',
      batchId: 'legacy-batch',
      levelId: 'special',
      levelName: '特等奖',
      round: 1,
      drawnAt: new Date().toISOString(),
    })
    expect(employeeDrawSequenceError(state)).toContain('顺序')
  })

  it('draws multiple rounds without repeating winners', () => {
    let state = stateWithEmployees()
    const winnerIds = new Set<string>()
    for (let draw = 0; draw < 10; draw += 1) {
      const result = performEmployeeDraw(state)
      state = result.state
      for (const winner of result.winners) {
        expect(winnerIds.has(winner.id)).toBe(false)
        winnerIds.add(winner.id)
      }
    }
    expect(winnerIds.size).toBe(69)
    expect(employeePool(state)).toHaveLength(731)
    expect(state.employeeCurrentLevelId).toBe('third')
    expect(state.employeeCurrentRound).toBe(6)
  })

  it('advances levels and restores the pointer on undo', () => {
    let state = stateWithEmployees()
    state = performEmployeeDraw(state).state
    expect(state.employeeCurrentLevelId).toBe('first')
    expect(state.employeeCurrentRound).toBe(1)
    state = performEmployeeDraw(state).state
    expect(state.employeeCurrentLevelId).toBe('second')
    const winnerCount = state.employeeWinners.length
    state = undoLastEmployeeBatch(state)
    expect(state.employeeWinners).toHaveLength(winnerCount - 3)
    expect(state.employeeCurrentLevelId).toBe('first')
    expect(state.employeeCurrentRound).toBe(1)
  })

  it('accepts a Vue reactive state without structuredClone errors', () => {
    const state = reactive(stateWithEmployees())
    state.config.companyName = '测试公司'
    const result = performEmployeeDraw(state)
    expect(result.winners).toHaveLength(1)
    expect(state.config.companyName).toBe('测试公司')
    expect(result.state.config.companyName).toBe('测试公司')
  })

  it('rejects a round when the remaining pool is too small', () => {
    const state = stateWithEmployees()
    state.employees = employees(2)
    state.config.prizeLevels = [
      { id: 'first', name: '一等奖', rounds: 1, winnersPerRound: 3 },
    ]
    state.employeeCurrentLevelId = 'first'
    expect(() => performEmployeeDraw(state)).toThrow('人数不足')
  })
})

describe('table lottery', () => {
  it('draws configured rounds without repeated table numbers', () => {
    let state = createInitialState()
    state.config.tableDrawCount = 20
    const selected: number[] = []
    for (let draw = 0; draw < 20; draw += 1) {
      const result = performTableDraw(state)
      state = result.state
      selected.push(result.winners[0].tableNumber)
    }
    expect(new Set(selected).size).toBe(20)
    expect(tablePool(state)).toHaveLength(50)
    state = undoLastTable(state)
    expect(state.tableWinners).toHaveLength(19)
    expect(tablePool(state)).toHaveLength(51)
  })
})

describe('CSV import', () => {
  it('parses Chinese headers, quoted commas and BOM', () => {
    const text = '\ufeff姓名,部门,工号\r\n张三,"研发,平台部",1001\r\n李四,市场部,1002\r\n'
    const result = parseEmployeeCsv(text)
    expect(result.errors).toHaveLength(0)
    expect(result.employees).toHaveLength(2)
    expect(result.employees[0].department).toBe('研发,平台部')
  })

  it('reports duplicate employee numbers', () => {
    const result = parseEmployeeCsv('姓名,部门,工号\n张三,研发部,1001\n李四,市场部,1001')
    expect(result.employees).toHaveLength(1)
    expect(result.errors[0]).toContain('重复')
  })

  it('decodes UTF-8 content', () => {
    const bytes = new TextEncoder().encode('姓名,部门,工号\n张三,研发部,1001')
    expect(decodeCsv(bytes.buffer)).toContain('张三')
  })
})
