const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('lottery', {
  loadState: () => ipcRenderer.invoke('lottery:load-state'),
  saveState: (state) => ipcRenderer.invoke('lottery:save-state', state),
  exportCsv: (payload) => ipcRenderer.invoke('lottery:export-csv', payload),
  chooseBackground: () => ipcRenderer.invoke('lottery:choose-background'),
  openPresentation: () => ipcRenderer.invoke('lottery:open-presentation'),
  closePresentation: () => ipcRenderer.invoke('lottery:close-presentation'),
  broadcastPlayback: (payload) => ipcRenderer.send('lottery:playback', payload),
  onPlayback: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('lottery:playback', listener)
    return () => ipcRenderer.removeListener('lottery:playback', listener)
  },
  onStateUpdated: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('lottery:state-updated', listener)
    return () => ipcRenderer.removeListener('lottery:state-updated', listener)
  },
})
