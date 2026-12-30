import type { AppState } from '../types'

function escapeCsv(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function csv(rows: Array<Array<string | number>>): string {
  return rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n')
}

export function employeeWinnersCsv(state: AppState): string {
  const rows: Array<Array<string | number>> = [
    ['奖项类型', '奖项', '轮次', '姓名', '部门', '工号', '抽取时间'],
  ]
  for (const winner of state.employeeWinners) {
    rows.push([
      winner.inserted ? '插队奖项' : '常规奖项',
      winner.levelName,
      winner.round,
      winner.name,
      winner.department,
      winner.employeeNumber,
      new Date(winner.drawnAt).toLocaleString('zh-CN'),
    ])
  }
  return csv(rows)
}

export function tableWinnersCsv(state: AppState): string {
  const rows: Array<Array<string | number>> = [['抽取顺序', '桌号', '抽取时间']]
  for (const winner of state.tableWinners) {
    rows.push([winner.round, winner.tableNumber, new Date(winner.drawnAt).toLocaleString('zh-CN')])
  }
  return csv(rows)
}

export function allWinnersCsv(state: AppState): string {
  const rows: Array<Array<string | number>> = [
    ['抽奖类型', '奖项类型', '奖项/顺序', '轮次', '姓名/桌号', '部门', '工号', '抽取时间'],
  ]
  for (const winner of state.employeeWinners) {
    rows.push([
      '员工抽奖',
      winner.inserted ? '插队奖项' : '常规奖项',
      winner.levelName,
      winner.round,
      winner.name,
      winner.department,
      winner.employeeNumber,
      new Date(winner.drawnAt).toLocaleString('zh-CN'),
    ])
  }
  for (const winner of state.tableWinners) {
    rows.push([
      '桌号抽奖',
      '桌号抽奖',
      `第 ${winner.round} 次`,
      winner.round,
      `${winner.tableNumber} 号桌`,
      '',
      '',
      new Date(winner.drawnAt).toLocaleString('zh-CN'),
    ])
  }
  return csv(rows)
}

export function logsCsv(state: AppState): string {
  const rows: Array<Array<string | number>> = [['时间', '类型', '操作', '详情']]
  for (const log of state.logs) {
    rows.push([new Date(log.time).toLocaleString('zh-CN'), log.kind, log.message, log.detail ?? ''])
  }
  return csv(rows)
}
