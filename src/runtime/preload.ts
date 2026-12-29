import { contextBridge, ipcRenderer } from 'electron'
import { BRIDGE_KEY, type RPCBridge, type RPCMessage, type RPCRequest, type RPCResponse } from './protocol.js'

export function installPreloadBridge(channelPrefix = 'electron-main-rpc'): void {
  if (!process.contextIsolated) {
    throw new Error('[electron-main-rpc] contextIsolation: true is required; no insecure fallback is provided')
  }
  const requestChannel = `${channelPrefix}:request`
  const responseChannel = `${channelPrefix}:response`
  const messageChannel = `${channelPrefix}:message`

  const bridge: RPCBridge = Object.freeze({
    invoke(request: RPCRequest): Promise<RPCResponse> {
      return ipcRenderer.invoke(requestChannel, request)
    },
    respond(response: RPCResponse): void {
      ipcRenderer.send(responseChannel, response)
    },
    on(listener: (message: RPCMessage) => void): () => void {
      const wrapped = (_event: unknown, message: RPCMessage) => listener(message)
      ipcRenderer.on(messageChannel, wrapped)
      return () => { ipcRenderer.removeListener(messageChannel, wrapped) }
    }
  })

  contextBridge.exposeInMainWorld(BRIDGE_KEY, bridge)
}
