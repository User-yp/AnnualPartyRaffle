import type {
  AppState,
  EmployeeDrawTask,
  EmployeeDrawResult,
  EmployeeWinner,
  LogEntry,
  LotteryConfig,
  PrizeLevel,
  TableDrawResult,
  TableWinner,
} from '../types'
import { createId } from './id'
import { cloneState } from './state'

const MAX_LOG_ENTRIES = 2000

export const defaultConfig: LotteryConfig = {
  companyName: '某某公司',
  background: '',
  prizeLevels: [
    { id: 'level-special', name: '特等奖', rounds: 1, winnersPerRound: 1 },
    { id: 'level-first', name: '一等奖', rounds: 1, winnersPerRound: 3 },
    { id: 'level-second', name: '二等奖', rounds: 3, winnersPerRound: 5 },
    { id: 'level-third', name: '三等奖', rounds: 5, winnersPerRound: 10 },
  ],
  tableStart: 1,
  tableEnd: 70,
  tableDrawCount: 10,
}

function now(): string {
  return new Date().toISOString()
}

export function addLog(
  state: AppState,
  kind: LogEntry['kind'],
  message: string,
  detail?: string,
): void {
  state.logs.unshift({ id: createId('log'), time: now(), kind, message, detail })
  state.logs = state.logs.slice(0, MAX_LOG_ENTRIES)
}

export function createInitialState(): AppState {
  const plan = createEmployeeDrawPlan(defaultConfig)
  return {
    version: 1,
    config: structuredClone(defaultConfig),
    employees: [],
    employeeWinners: [],
    tableWinners: [],
    employeeCurrentLevelId: defaultConfig.prizeLevels[0]?.id ?? '',
    employeeCurrentRound: 1,
    employeeDrawPlan: plan,
    employeeCurrentDrawId: plan[0]?.id ?? '',
    logs: [],
    lastSavedAt: null,
  }
}

export function createEmployeeDrawPlan(config: LotteryConfig): EmployeeDrawTask[] {
  const tasks: EmployeeDrawTask[] = []
  for (const level of config.prizeLevels) {
    for (let round = 1; round <= level.rounds; round += 1) {
      tasks.push({
        id: createId('draw-task'),
        levelId: level.id,
        levelName: level.name,
        round,
        totalRounds: level.rounds,
        winnersPerRound: level.winnersPerRound,
        inserted: false,
        completedBatchId: null,
      })
    }
  }
  return tasks
}

function secureRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new Error('随机范围必须大于 0')
  }
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive
  const values = new Uint32Array(1)
  do {
    globalThis.crypto.getRandomValues(values)
  } while (values[0] >= limit)
  return values[0] % maxExclusive
}

export function secureSample<T>(items: readonly T[], count: number): T[] {
  if (!Number.isInteger(count) || count < 0) throw new Error('抽取人数无效')
  if (count > items.length) throw new Error(`人数不足：需要 ${count} 人，仅剩 ${items.length} 人`)
  const copy = [...items]
  for (let index = 0; index < count; index += 1) {
    const swapIndex = index + secureRandomInt(copy.length - index)
    ;[copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]]
  }
  return copy.slice(0, count)
}

export function employeePool(state: AppState) {
  const winnerIds = new Set(state.employeeWinners.map((winner) => winner.id))
  return state.employees.filter((employee) => !winnerIds.has(employee.id))
}

export function tablePool(state: AppState): number[] {
  const selected = new Set(state.tableWinners.map((winner) => winner.tableNumber))
  const values: number[] = []
  for (let table = state.config.tableStart; table <= state.config.tableEnd; table += 1) {
    if (!selected.has(table)) values.push(table)
  }
  return values
}

export function currentDrawTask(state: AppState): EmployeeDrawTask | undefined {
  return state.employeeDrawPlan.find((task) => task.id === state.employeeCurrentDrawId)
}

export function currentLevel(state: AppState): PrizeLevel | undefined {
  const task = currentDrawTask(state)
  if (!task) return undefined
  return {
    id: task.levelId,
    name: task.levelName,
    rounds: task.totalRounds,
    winnersPerRound: task.winnersPerRound,
  }
}

function planMatchesConfig(plan: EmployeeDrawTask[], config: LotteryConfig): boolean {
  const expected = config.prizeLevels.flatMap((level) =>
    Array.from({ length: level.rounds }, (_, index) => ({
      levelId: level.id,
      levelName: level.name,
      round: index + 1,
      totalRounds: level.rounds,
      winnersPerRound: level.winnersPerRound,
    })),
  )
  if (plan.length !== expected.length) return false
  return plan.every((task, index) => {
    const wanted = expected[index]
    return (
      task.levelId === wanted.levelId &&
      task.levelName === wanted.levelName &&
      task.round === wanted.round &&
      task.totalRounds === wanted.totalRounds &&
      task.winnersPerRound === wanted.winnersPerRound
    )
  })
}

function batchForKey(winners: EmployeeWinner[], levelId: string, round: number): string | null {
  return (
    winners.find(
      (winner) =>
        winner.levelId === levelId &&
        winner.round === round &&
        winner.inserted === false,
    )?.batchId ??
    winners.find((winner) => winner.levelId === levelId && winner.round === round)?.batchId ??
    null
  )
}

/**
 * The draw plan is the ordered queue of individual rounds. Operator-inserted
 * prizes add tasks at the current queue position, so they can interrupt a
 * partially completed level or extend an already completed event.
 */
export function synchronizeEmployeeDrawState(state: AppState): void {
  const activeWinners = Array.isArray(state.employeeWinners)
    ? state.employeeWinners.filter((winner) => !winner.archived)
    : []
  const hasPlan = Array.isArray(state.employeeDrawPlan) && state.employeeDrawPlan.length > 0
  const hasInsertedPlan = hasPlan && state.employeeDrawPlan.some((task) => task.inserted)
  const hasOldConfigOnly = activeWinners.length === 0 && !hasInsertedPlan
  if (!hasPlan || (hasOldConfigOnly && !planMatchesConfig(state.employeeDrawPlan, state.config))) {
    state.employeeDrawPlan = createEmployeeDrawPlan(state.config)
  }

  const winners = activeWinners
  for (const task of state.employeeDrawPlan) {
    const candidate = winners.find(
      (winner) =>
        winner.batchId === task.completedBatchId &&
        winner.levelId === task.levelId &&
        winner.round === task.round,
    )
    task.completedBatchId = candidate?.batchId ?? null
    if (!task.completedBatchId) {
      task.completedBatchId = batchForKey(winners, task.levelId, task.round)
    }
  }

  const nextTask = state.employeeDrawPlan.find((task) => !task.completedBatchId)
  if (nextTask) {
    state.employeeCurrentDrawId = nextTask.id
    state.employeeCurrentLevelId = nextTask.levelId
    state.employeeCurrentRound = nextTask.round
    return
  }

  const lastTask = state.employeeDrawPlan.at(-1)
  state.employeeCurrentDrawId = ''
  state.employeeCurrentLevelId = lastTask?.levelId ?? state.config.prizeLevels[0]?.id ?? ''
  state.employeeCurrentRound = lastTask ? lastTask.round + 1 : 1
}

export function employeeDrawSequenceError(state: AppState): string | null {
  const firstIncomplete = state.employeeDrawPlan.findIndex((task) => !task.completedBatchId)
  const completedPrefix =
    firstIncomplete < 0 ? state.employeeDrawPlan : state.employeeDrawPlan.slice(0, firstIncomplete)
  const completedAfterGap =
    firstIncomplete < 0
      ? []
      : state.employeeDrawPlan.slice(firstIncomplete + 1).filter((task) => task.completedBatchId)
  if (completedAfterGap.length > 0) {
    return '员工中奖记录顺序与当前抽奖队列不一致，请检查或重置员工抽奖'
  }

  const actual: Array<{ levelId: string; round: number }> = []
  let previousBatchId = ''
  for (const winner of state.employeeWinners) {
    if (winner.archived) continue
    if (winner.batchId === previousBatchId) continue
    previousBatchId = winner.batchId
    actual.push({ levelId: winner.levelId, round: winner.round })
  }
  if (actual.length !== completedPrefix.length) {
    return '员工中奖记录顺序与当前抽奖队列不一致，请检查或重置员工抽奖'
  }
  for (let index = 0; index < actual.length; index += 1) {
    const task = completedPrefix[index]
    if (actual[index].levelId !== task.levelId || actual[index].round !== task.round) {
      return '员工中奖记录顺序与当前抽奖队列不一致，请检查或重置员工抽奖'
    }
  }
  return null
}

export function totalPlannedWinners(config: LotteryConfig): number {
  return config.prizeLevels.reduce(
    (total, level) => total + level.rounds * level.winnersPerRound,
    0,
  )
}

export function performEmployeeDraw(source: AppState): EmployeeDrawResult {
  const state = cloneState(source)
  synchronizeEmployeeDrawState(state)
  const task = currentDrawTask(state)
  if (!task) throw new Error('所有员工奖项已全部抽完')

  const winners = secureSample(employeePool(state), task.winnersPerRound)
  const batchId = createId('employee-batch')
  const drawnAt = now()
  const records: EmployeeWinner[] = winners.map((employee) => ({
    ...employee,
    recordId: createId('employee-winner'),
    batchId,
    levelId: task.levelId,
    levelName: task.levelName,
    round: task.round,
    drawnAt,
    inserted: task.inserted,
  }))

  task.completedBatchId = batchId
  state.employeeWinners.push(...records)
  addLog(
    state,
    'draw',
    `${task.levelName}第 ${task.round} 轮抽取完成${task.inserted ? '（插队奖项）' : ''}`,
    records.map((record) => `${record.name}（${record.department} / ${record.employeeNumber}）`).join('、'),
  )
  synchronizeEmployeeDrawState(state)
  return { state, winners: records, batchId }
}

export function insertEmployeePrize(
  source: AppState,
  input: { name: string; rounds: number; winnersPerRound: number },
): AppState {
  const name = input.name.trim()
  const { rounds, winnersPerRound } = input
  if (!name) throw new Error('请输入插队奖项名称')
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error('插队奖项轮数必须大于 0')
  if (!Number.isInteger(winnersPerRound) || winnersPerRound < 1) {
    throw new Error('插队奖项每轮人数必须大于 0')
  }

  const state = cloneState(source)
  synchronizeEmployeeDrawState(state)
  const currentIndex = state.employeeDrawPlan.findIndex(
    (task) => task.id === state.employeeCurrentDrawId,
  )
  const insertIndex = currentIndex >= 0 ? currentIndex : state.employeeDrawPlan.length
  const pendingWinners = state.employeeDrawPlan
    .slice(insertIndex)
    .reduce((total, task) => total + task.winnersPerRound, 0)
  const addedWinners = rounds * winnersPerRound
  const remaining = employeePool(state).length
  if (pendingWinners + addedWinners > remaining) {
    throw new Error(
      `插入后队列还需抽取 ${pendingWinners + addedWinners} 人，但当前只剩 ${remaining} 人`,
    )
  }

  const levelId = createId('inserted-level')
  const tasks: EmployeeDrawTask[] = Array.from({ length: rounds }, (_, index) => ({
    id: createId('inserted-task'),
    levelId,
    levelName: name,
    round: index + 1,
    totalRounds: rounds,
    winnersPerRound,
    inserted: true,
    completedBatchId: null,
  }))
  state.employeeDrawPlan.splice(insertIndex, 0, ...tasks)
  synchronizeEmployeeDrawState(state)
  addLog(
    state,
    'config',
    `插队新增奖项：${name}`,
    `${rounds} 轮，每轮 ${winnersPerRound} 人，将优先于原队列抽取`,
  )
  return state
}

export function performTableDraw(source: AppState): TableDrawResult {
  const state = cloneState(source)
  const pool = tablePool(state)
  if (pool.length === 0) throw new Error('所有桌号均已抽取')
  if (state.tableWinners.length >= state.config.tableDrawCount) {
    throw new Error('已达到配置的桌号抽取次数')
  }
  const tableNumber = secureSample(pool, 1)[0]
  const batchId = createId('table-batch')
  const round = state.tableWinners.length + 1
  const winner: TableWinner = {
    recordId: createId('table-winner'),
    batchId,
    tableNumber,
    round,
    drawnAt: now(),
  }
  state.tableWinners.push(winner)
  addLog(state, 'draw', `桌号第 ${round} 次抽取完成`, `${tableNumber} 号桌`)
  return { state, winners: [winner], batchId }
}

export function undoLastEmployeeBatch(source: AppState): AppState {
  const last = source.employeeWinners.at(-1)
  if (!last) throw new Error('没有可撤销的员工抽奖记录')
  const state = cloneState(source)
  const removed = state.employeeWinners.filter((winner) => winner.batchId === last.batchId)
  state.employeeWinners = state.employeeWinners.filter(
    (winner) => winner.batchId !== last.batchId,
  )
  synchronizeEmployeeDrawState(state)
  addLog(
    state,
    'undo',
    `撤销${last.levelName}第 ${last.round} 轮`,
    removed.map((winner) => winner.name).join('、'),
  )
  return state
}

export function undoLastTable(source: AppState): AppState {
  const last = source.tableWinners.at(-1)
  if (!last) throw new Error('没有可撤销的桌号抽奖记录')
  const state = cloneState(source)
  state.tableWinners = state.tableWinners.filter((winner) => winner.batchId !== last.batchId)
  addLog(state, 'undo', `撤销桌号第 ${last.round} 次抽取`, `${last.tableNumber} 号桌`)
  return state
}

export function groupEmployeeWinners(state: AppState) {
  const groups = new Map<
    string,
    { level: PrizeLevel; rounds: Array<{ round: number; winners: EmployeeWinner[] }> }
  >()
  for (const winner of state.employeeWinners) {
    let group = groups.get(winner.levelId)
    if (!group) {
      group = {
        level: {
          id: winner.levelId,
          name: winner.levelName,
          rounds: winner.round,
          winnersPerRound: 0,
        },
        rounds: [],
      }
      groups.set(winner.levelId, group)
    }
    let round = group.rounds.find((entry) => entry.round === winner.round)
    if (!round) {
      round = { round: winner.round, winners: [] }
      group.rounds.push(round)
    }
    round.winners.push(winner)
    group.level.rounds = Math.max(group.level.rounds, winner.round)
    group.level.winnersPerRound = Math.max(group.level.winnersPerRound, round.winners.length)
  }
  return [...groups.values()].map((group) => ({
    ...group,
    rounds: group.rounds.sort((left, right) => left.round - right.round),
  }))
}

export function resolveEmployeePrizeSummaryId(state: AppState): string {
  const latestWinner = state.employeeWinners.at(-1)
  if (latestWinner) return latestWinner.levelId
  return currentDrawTask(state)?.levelId ?? ''
}

export function employeePrizeSummary(state: AppState, levelId: string) {
  const tasks = state.employeeDrawPlan.filter((task) => task.levelId === levelId)
  const taskRounds = tasks
    .map((task) => ({
      round: task.round,
      winners: state.employeeWinners.filter(
        (winner) =>
          winner.batchId === task.completedBatchId &&
          winner.levelId === task.levelId &&
          winner.round === task.round,
      ),
    }))
    .filter((entry) => entry.winners.length > 0)
  const first = tasks[0]
  const fallbackWinners = state.employeeWinners.filter((winner) => winner.levelId === levelId)
  const rounds =
    taskRounds.length > 0
      ? taskRounds
      : [...new Set(fallbackWinners.map((winner) => winner.round))]
          .sort((left, right) => left - right)
          .map((round) => ({
            round,
            winners: fallbackWinners.filter((winner) => winner.round === round),
          }))
  const completedRounds = rounds.length
  return {
    levelId,
    levelName: first?.levelName ?? fallbackWinners[0]?.levelName ?? '',
    totalRounds: first?.totalRounds ?? completedRounds,
    completedRounds,
    isComplete:
      tasks.length > 0
        ? tasks.every((task) => Boolean(task.completedBatchId))
        : fallbackWinners.length > 0,
    inserted: first?.inserted ?? fallbackWinners[0]?.inserted ?? false,
    rounds,
  }
}

export function resetEmployeePrizeConfiguration(source: AppState): AppState {
  const state = cloneState(source)
  for (const winner of state.employeeWinners) winner.archived = true
  state.config.prizeLevels = []
  state.employeeDrawPlan = []
  state.employeeCurrentDrawId = ''
  state.employeeCurrentLevelId = ''
  state.employeeCurrentRound = 1
  addLog(
    state,
    'config',
    '重置奖项配置',
    `保留历史中奖记录 ${state.employeeWinners.length} 条，已中奖员工不会重新进入抽奖池`,
  )
  return state
}

export function configValidation(state: AppState): string[] {
  const errors: string[] = []
  const config = state.config
  if (!config.companyName.trim()) errors.push('请填写公司名称')
  if (config.prizeLevels.length === 0) errors.push('至少配置一个员工奖项')
  for (const level of config.prizeLevels) {
    if (!level.name.trim()) errors.push('奖项名称不能为空')
    if (!Number.isInteger(level.rounds) || level.rounds < 1) {
      errors.push(`${level.name || '未命名奖项'}的轮数必须大于 0`)
    }
    if (!Number.isInteger(level.winnersPerRound) || level.winnersPerRound < 1) {
      errors.push(`${level.name || '未命名奖项'}的每轮人数必须大于 0`)
    }
    const levelWinners = state.employeeWinners.filter((winner) => winner.levelId === level.id)
    const completedRounds = levelWinners.length
      ? Math.max(...levelWinners.map((winner) => winner.round))
      : 0
    if (completedRounds > level.rounds) {
      errors.push(
        `${level.name || '未命名奖项'}已有 ${completedRounds} 轮记录，轮数不能减少到 ${level.rounds}`,
      )
    }
  }
  const pendingWinners = state.employeeDrawPlan
    .filter((task) => !task.completedBatchId)
    .reduce((total, task) => total + task.winnersPerRound, 0)
  const remainingEmployees = employeePool(state).length
  if (remainingEmployees > 0 && pendingWinners > remainingEmployees) {
    errors.push(
      `剩余奖项计划抽取 ${pendingWinners} 人，超过可抽员工 ${remainingEmployees} 人`,
    )
  }
  if (config.tableStart < 1 || config.tableEnd < config.tableStart) {
    errors.push('桌号范围无效')
  }
  const availableTables = config.tableEnd - config.tableStart + 1
  if (config.tableDrawCount < 0 || config.tableDrawCount > availableTables) {
    errors.push(`桌号抽取次数不能超过 ${availableTables}`)
  }
  if (config.tableDrawCount < state.tableWinners.length) {
    errors.push(`已经抽取 ${state.tableWinners.length} 桌，抽取次数不能更小`)
  }
  if (
    state.tableWinners.some(
      (winner) =>
        winner.tableNumber < config.tableStart || winner.tableNumber > config.tableEnd,
    )
  ) {
    errors.push('修改后的桌号范围不包含已经中奖的桌号')
  }
  const sequenceError = employeeDrawSequenceError(state)
  if (sequenceError) errors.push(sequenceError)
  return errors
}
