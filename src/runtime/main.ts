import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { MainDispatcher, type MainDispatcherOptions, type ServiceDefinitions } from './main-dispatcher.js'
import type { ClassPolicy } from './objects/object-registry.js'
import type { MainTransport, RPCRequest, RPCResponse, RPCTransportContext } from './protocol.js'

export interface BootstrapMainOptions {
  channelPrefix: string
  services: ServiceDefinitions
  classPolicies?: ReadonlyMap<string, ClassPolicy>
  timeout?: number
  debug?: boolean
}

export function bootstrapMainRPC(options: BootstrapMainOptions): MainDispatcher {
  const requestChannel = `${options.channelPrefix}:request`
  const responseChannel = `${options.channelPrefix}:response`
  const messageChannel = `${options.channelPrefix}:message`

  const isTrusted = (event: IpcMainInvokeEvent): boolean => {
    if (event.senderFrame !== event.sender.mainFrame) return false
    if (!BrowserWindow.fromWebContents(event.sender)) return false
    const value = event.sender.getURL()
    try {
      const url = new URL(value)
      if (url.protocol === 'file:') return true
      const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
      return !app.isPackaged && local && (url.protocol === 'http:' || url.protocol === 'https:')
    } catch {
      return false
    }
  }

  const cleanupListeners = new Set<(id: number) => void>()
  const transport: MainTransport = {
    handleRequest(handler) {
      ipcMain.handle(requestChannel, async (event, request: RPCRequest) => {
        const context: RPCTransportContext & { trusted?: boolean } = {
          webContentsId: event.sender.id,
          trusted: isTrusted(event)
        }
        return handler(context, request)
      })
    },
    handleResponse(handler) {
      ipcMain.on(responseChannel, (event, response: RPCResponse) => {
        if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return
        if (!BrowserWindow.fromWebContents(event.sender)) return
        handler({ webContentsId: event.sender.id }, response)
      })
    },
    send(webContentsId, message) {
      const window = BrowserWindow.fromId(webContentsId)
      if (!window || window.webContents.isDestroyed()) throw new Error(`Renderer ${webContentsId} is unavailable`)
      window.webContents.send(messageChannel, message)
    },
    validate(context) {
      return (context as RPCTransportContext & { trusted?: boolean }).trusted === true
    },
    onCleanup(listener) {
      cleanupListeners.add(listener)
    }
  }

  app.on('web-contents-created', (_event, contents) => {
    const cleanup = () => {
      for (const listener of cleanupListeners) listener(contents.id)
    }
    contents.on('destroyed', cleanup)
    contents.on('render-process-gone', cleanup)
    contents.on('did-start-navigation', (_event, _url, _inPage, isMainFrame) => {
      if (isMainFrame) cleanup()
    })
  })

  const dispatcherOptions: MainDispatcherOptions = {
    services: options.services,
    transport,
    timeout: options.timeout ?? 30_000,
    debug: options.debug ?? false
  }
  if (options.classPolicies) dispatcherOptions.classPolicies = options.classPolicies
  return new MainDispatcher(dispatcherOptions).register()
}

export { MainDispatcher } from './main-dispatcher.js'
export type { ServiceDefinitions, ServiceModule, ServiceExportMap, ServiceExportKind } from './main-dispatcher.js'
export type { MainTransport, RPCTransportContext } from './protocol.js'
