const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  powerSaveBlocker,
  protocol,
  screen,
} = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL)
let mainWindow = null
let presentationWindow = null
let displaySleepBlocker = null

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lottery-asset',
    privileges: { secure: true, standard: true, supportFetchAPI: true },
  },
])

function assetRoot() {
  return path.join(app.getPath('userData'), 'lottery-assets')
}

function dataRoot() {
  return path.join(app.getPath('userData'), 'lottery-data')
}

async function readState() {
  const file = path.join(dataRoot(), 'state.json')
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return null
  }
}

async function writeJsonAtomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await fs.writeFile(temporary, JSON.stringify(value, null, 2), 'utf8')
  await fs.rename(temporary, file)
}

async function createWindow(url, role, bounds) {
  const window = new BrowserWindow({
    width: bounds?.width ?? (role === 'main' ? 1460 : 1280),
    height: bounds?.height ?? (role === 'main' ? 920 : 800),
    x: bounds?.x,
    y: bounds?.y,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#160707',
    title: '年会抽奖',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') {
      window.setFullScreen(!window.isFullScreen())
      event.preventDefault()
    }
    if (input.key === 'Escape' && window.isFullScreen()) {
      window.setFullScreen(false)
      event.preventDefault()
    }
  })
  window.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith('http://127.0.0.1:5173') && !target.startsWith('file:')) {
      event.preventDefault()
    }
  })
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    if (role === 'main') mainWindow = null
    if (role === 'presentation') {
      presentationWindow = null
      if (displaySleepBlocker !== null) {
        powerSaveBlocker.stop(displaySleepBlocker)
        displaySleepBlocker = null
      }
    }
  })

  await window.loadURL(url)
  return window
}

async function loadApp(window, hash = '') {
  if (isDev) {
    await window.loadURL(`${process.env.VITE_DEV_SERVER_URL}${hash}`)
  } else {
    await window.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { hash })
  }
}

async function createMainWindow() {
  mainWindow = await createWindow(
    isDev ? `${process.env.VITE_DEV_SERVER_URL}/#/` : 'about:blank',
    'main',
  )
  if (!isDev) await loadApp(mainWindow)
}

async function createPresentationWindow() {
  if (presentationWindow && !presentationWindow.isDestroyed()) {
    presentationWindow.focus()
    return
  }
  const primary = screen.getPrimaryDisplay()
  const target = screen.getAllDisplays().find((display) => display.id !== primary.id) ?? primary
  const bounds = target.workArea
  presentationWindow = await createWindow(
    isDev ? `${process.env.VITE_DEV_SERVER_URL}/#/presentation` : 'about:blank',
    'presentation',
    bounds,
  )
  if (!isDev) await loadApp(presentationWindow, '/presentation')
  presentationWindow.setFullScreen(true)
  displaySleepBlocker ??= powerSaveBlocker.start('prevent-display-sleep')
}

app.whenReady().then(async () => {
  protocol.handle('lottery-asset', (request) => {
    const requested = new URL(request.url)
    const safeName = path.basename(decodeURIComponent(requested.pathname))
    return net.fetch(pathToFileURL(path.join(assetRoot(), safeName)).toString())
  })

  await fs.mkdir(dataRoot(), { recursive: true })
  await fs.mkdir(assetRoot(), { recursive: true })

  ipcMain.handle('lottery:load-state', readState)

  ipcMain.handle('lottery:save-state', async (event, state) => {
    const target = path.join(dataRoot(), 'state.json')
    const previous = await readState().catch(() => null)
    if (previous) {
      const backup = path.join(dataRoot(), 'backups', `state-${Date.now()}.json`)
      await writeJsonAtomic(backup, previous)
    }
    await writeJsonAtomic(target, state)
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.webContents !== event.sender) {
        window.webContents.send('lottery:state-updated', state)
      }
    }
    return { savedAt: new Date().toISOString() }
  })

  ipcMain.handle('lottery:export-csv', async (_event, payload) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出中奖名单',
      defaultPath: payload.fileName,
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
    })
    if (result.canceled || !result.filePath) return false
    await fs.writeFile(result.filePath, `\ufeff${payload.content}`, 'utf8')
    return true
  })

  ipcMain.handle('lottery:choose-background', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择活动背景',
      properties: ['openFile'],
      filters: [
        { name: '背景图片或视频', extensions: ['png', 'jpg', 'jpeg', 'webp', 'mp4'] },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return null
    const source = result.filePaths[0]
    const extension = path.extname(source).toLowerCase()
    const name = `background-${Date.now()}${extension}`
    await fs.copyFile(source, path.join(assetRoot(), name))
    return `lottery-asset://assets/${encodeURIComponent(name)}`
  })

  ipcMain.handle('lottery:open-presentation', createPresentationWindow)
  ipcMain.handle('lottery:close-presentation', () => presentationWindow?.close())
  ipcMain.on('lottery:playback', (event, payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.webContents !== event.sender) window.webContents.send('lottery:playback', payload)
    }
  })

  await createMainWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
