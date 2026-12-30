import type { Employee, ImportResult } from '../types'
import { createId } from './id'

function parseRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]
    if (char === '"') {
      if (quoted && next === '"') {
        cell += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (char === ',' && !quoted) {
      row.push(cell.trim())
      cell = ''
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && next === '\n') index += 1
      row.push(cell.trim())
      if (row.some((value) => value.length > 0)) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += char
    }
  }
  row.push(cell.trim())
  if (row.some((value) => value.length > 0)) rows.push(row)
  return rows
}

function findColumn(headers: string[], aliases: string[]): number {
  const normalized = headers.map((header) => header.replace(/\s/g, '').toLowerCase())
  return normalized.findIndex((header) => aliases.includes(header))
}

export function decodeCsv(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}

export function parseEmployeeCsv(text: string): ImportResult {
  const rows = parseRows(text.replace(/^\ufeff/, ''))
  const errors: string[] = []
  const warnings: string[] = []
  if (rows.length < 2) {
    return { employees: [], errors: ['CSV 中没有员工数据'], warnings }
  }

  const headers = rows[0]
  const nameIndex = findColumn(headers, ['姓名', 'name', '员工姓名'])
  const departmentIndex = findColumn(headers, ['部门', 'department', '所属部门'])
  const numberIndex = findColumn(headers, ['工号', 'employeeid', 'employee_id', '编号', 'id'])
  const missing: string[] = []
  if (nameIndex < 0) missing.push('姓名')
  if (departmentIndex < 0) missing.push('部门')
  if (numberIndex < 0) missing.push('工号')
  if (missing.length > 0) {
    return { employees: [], errors: [`CSV 缺少列：${missing.join('、')}`], warnings }
  }

  const employees: Employee[] = []
  const seenNumbers = new Set<string>()
  rows.slice(1).forEach((row, offset) => {
    const line = offset + 2
    const name = row[nameIndex]?.trim() ?? ''
    const department = row[departmentIndex]?.trim() ?? ''
    const employeeNumber = row[numberIndex]?.trim() ?? ''
    if (!name || !employeeNumber) {
      errors.push(`第 ${line} 行缺少姓名或工号`)
      return
    }
    if (!department) warnings.push(`第 ${line} 行部门为空`)
    if (seenNumbers.has(employeeNumber)) {
      errors.push(`第 ${line} 行工号 ${employeeNumber} 重复`)
      return
    }
    seenNumbers.add(employeeNumber)
    employees.push({ id: createId('employee'), name, department, employeeNumber })
  })
  return { employees, errors, warnings }
}

export function sampleCsv(): string {
  return '姓名,部门,工号\n张三,研发部,10001\n李四,市场部,10002\n'
}
