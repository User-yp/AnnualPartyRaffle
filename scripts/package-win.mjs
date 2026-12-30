import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const sevenZip = require('7zip-bin').path7za
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const release = process.argv[2]
  ? path.resolve(root, process.argv[2])
  : path.join(root, 'release')
const unpacked = path.join(release, 'win-unpacked')
const packageInfo = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const archiveName = `annual-lottery-${packageInfo.version}-win-x64.zip`
const archive = path.join(release, archiveName)
const transfer = path.join(release, 'transfer')
const maxPartSize = 20 * 1024 * 1024

await rm(transfer, { recursive: true, force: true })
await mkdir(transfer, { recursive: true })
await rm(archive, { force: true })
await rm(`${archive}.sha256`, { force: true })
execFileSync(sevenZip, ['a', '-tzip', '-mx=9', archive, 'win-unpacked/*'], {
  cwd: release,
  stdio: 'inherit',
})

async function sha256File(file) {
  const hash = createHash('sha256')
  await new Promise((resolve, reject) => {
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', resolve)
      .on('error', reject)
  })
  return hash.digest('hex')
}

const archiveStat = await stat(archive)
const fullHash = await sha256File(archive)
const checksum = `${fullHash}  ${archiveName}\n`
await writeFile(path.join(transfer, `${archiveName}.sha256`), checksum, 'utf8')

if (archiveStat.size <= maxPartSize) {
  await rename(archive, path.join(transfer, archiveName))
  console.log(`Created ${path.join(transfer, archiveName)}`)
  console.log(`SHA-256 ${checksum.trim()}`)
} else {
  const buffer = await readFile(archive)
  const partNames = []
  const partChecksums = []
  for (let offset = 0, index = 1; offset < buffer.length; offset += maxPartSize, index += 1) {
    const partName = `${archiveName}.${String(index).padStart(3, '0')}`
    const part = buffer.subarray(offset, Math.min(offset + maxPartSize, buffer.length))
    await writeFile(path.join(transfer, partName), part)
    const partHash = createHash('sha256').update(part).digest('hex')
    partNames.push(partName)
    partChecksums.push(`${partHash}  ${partName}`)
  }
  await rm(archive, { force: true })
  await writeFile(
    path.join(transfer, `${archiveName}.parts.sha256`),
    `${partChecksums.join('\n')}\n`,
    'utf8',
  )
  const sources = partNames.map((name) => `"${name}"`).join('+')
  const restoreScript = [
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    'echo Rebuilding release archive...',
    `if exist "${archiveName}" del /f /q "${archiveName}"`,
    `copy /b ${sources} "${archiveName}" >nul`,
    'if errorlevel 1 goto failed',
    `certutil -hashfile "${archiveName}" SHA256`,
    'echo.',
    'echo Archive restored successfully.',
    'pause',
    'exit /b 0',
    ':failed',
    'echo Failed to restore archive.',
    'pause',
    'exit /b 1',
    '',
  ].join('\r\n')
  await writeFile(path.join(transfer, 'restore-release.cmd'), restoreScript, 'ascii')
  await writeFile(
    path.join(transfer, 'README.txt'),
    [
      `发布包已拆分为 ${partNames.length} 个分卷，每个分卷不超过 20 MiB。`,
      '将所有文件放在同一目录，双击 restore-release.cmd 即可合并。',
      `合并后的文件名为 ${archiveName}。`,
      '合并完成后可对照 .zip.sha256 文件校验完整压缩包。',
      '请勿单独解压编号分卷，必须先执行合并脚本。',
      '',
    ].join('\r\n'),
    'utf8',
  )
  console.log(`Created ${partNames.length} split archives in ${transfer}`)
  console.log(`Parts: ${partNames.join(', ')}`)
  console.log(`SHA-256 ${checksum.trim()}`)
}
