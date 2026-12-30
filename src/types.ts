export interface Employee {
  id: string
  name: string
  department: string
  employeeNumber: string
}

export interface PrizeLevel {
  id: string
  name: string
  rounds: number
  winnersPerRound: number
}

export interface LotteryConfig {
  companyName: string
  background: string
  prizeLevels: PrizeLevel[]
  tableStart: number
  tableEnd: number
  tableDrawCount: number
}

export interface EmployeeWinner extends Employee {
  recordId: string
  batchId: string
  levelId: string
  levelName: string
  round: number
  drawnAt: string
  inserted?: boolean
  archived?: boolean
}

export interface EmployeeDrawTask {
  id: string
  levelId: string
  levelName: string
  round: number
  totalRounds: number
  winnersPerRound: number
  inserted: boolean
  completedBatchId: string | null
}

export interface TableWinner {
  recordId: string
  batchId: string
  tableNumber: number
  round: number
  drawnAt: string
}

export type LogKind = 'system' | 'config' | 'import' | 'draw' | 'undo' | 'export'

export interface LogEntry {
  id: string
  time: string
  kind: LogKind
  message: string
  detail?: string
}

export interface AppState {
  version: 1
  config: LotteryConfig
  employees: Employee[]
  employeeWinners: EmployeeWinner[]
  tableWinners: TableWinner[]
  employeeCurrentLevelId: string
  employeeCurrentRound: number
  employeeDrawPlan: EmployeeDrawTask[]
  employeeCurrentDrawId: string
  logs: LogEntry[]
  lastSavedAt: string | null
}

export interface EmployeeDrawResult {
  state: AppState
  winners: EmployeeWinner[]
  batchId: string
}

export interface TableDrawResult {
  state: AppState
  winners: TableWinner[]
  batchId: string
}

export interface ImportResult {
  employees: Employee[]
  errors: string[]
  warnings: string[]
}
