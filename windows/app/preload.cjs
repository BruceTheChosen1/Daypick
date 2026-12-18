const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('daypick', {
  beforeClose: (flush) => {
    ipcRenderer.on('daypick-close', async () => {
      if (await flush()) ipcRenderer.send('daypick-ready')
    })
  },
  setLanguage: (choice) => ipcRenderer.invoke('daypick', 'setLanguage', { choice }),
  run: (type, params) => ipcRenderer.invoke('daypick', type, params),
})
