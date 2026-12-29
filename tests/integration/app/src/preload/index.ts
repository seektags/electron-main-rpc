import { contextBridge, ipcRenderer } from 'electron'

// Test reporting is deliberately separate from the RPC Bridge.
contextBridge.exposeInMainWorld('__integrationTest', {
  send(result: unknown) { ipcRenderer.send('integration:result', result) }
})
