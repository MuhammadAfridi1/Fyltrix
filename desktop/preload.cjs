const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('fyltrix', {
  saveFile: (job, name) => ipcRenderer.invoke('save-file', job, name),
  saveAll: (jobs) => ipcRenderer.invoke('save-all', jobs),
  saveZip: (jobs, name) => ipcRenderer.invoke('save-zip', jobs, name),
  show: (path) => ipcRenderer.invoke('show', path),
})
