import { MainDispatcher, type MainDispatcherOptions } from '../../src/runtime/main-dispatcher.js'
import { RendererClient } from '../../src/runtime/renderer-client.js'
import type { MainTransport, RPCBridge, RPCMessage, RPCRequest, RPCResponse, RPCTransportContext } from '../../src/runtime/protocol.js'

export class MemoryRPCNetwork {
  readonly contexts = new Set<number>()
  readonly trusted = new Set<number>()
  readonly clients = new Map<number, RendererClient>()
  private requestHandler?: (context: RPCTransportContext, request: RPCRequest) => Promise<RPCResponse>
  private responseHandler?: (context: RPCTransportContext, response: RPCResponse) => void
  private cleanupHandler?: (id: number) => void
  private readonly listeners = new Map<number, Set<(message: RPCMessage) => void>>()

  readonly transport: MainTransport = {
    handleRequest: handler => { this.requestHandler = handler },
    handleResponse: handler => { this.responseHandler = handler },
    send: (id, message) => {
      const listeners = this.listeners.get(id)
      if (!listeners?.size) throw new Error(`No renderer listener: ${id}`)
      queueMicrotask(() => listeners.forEach(listener => listener(message)))
    },
    validate: context => this.trusted.has(context.webContentsId),
    onCleanup: listener => { this.cleanupHandler = listener }
  }

  createMain(options: Omit<MainDispatcherOptions, 'transport'>): MainDispatcher {
    return new MainDispatcher({ ...options, transport: this.transport }).register()
  }

  createRenderer(id: number, timeout = 1000): RendererClient {
    const bridge = this.createBridge(id)
    const client = new RendererClient({ bridge, timeout })
    this.clients.set(id, client)
    return client
  }

  createBridge(id: number): RPCBridge {
    this.contexts.add(id)
    this.trusted.add(id)
    const listeners = new Set<(message: RPCMessage) => void>()
    this.listeners.set(id, listeners)
    return {
      invoke: request => {
        if (!this.requestHandler) throw new Error('Main is not registered')
        return this.requestHandler({ webContentsId: id }, request)
      },
      respond: response => this.responseHandler?.({ webContentsId: id }, response),
      on: listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
  }

  async rawInvoke<T>(id: number, request: Omit<RPCRequest, 'id'>): Promise<T> {
    if (!this.requestHandler) throw new Error('Main is not registered')
    const full = { ...request, id: Math.random().toString(36) } as RPCRequest
    const response = await this.requestHandler({ webContentsId: id }, full)
    if (!response.success) throw new Error(response.error?.message)
    return response.data as T
  }

  close(id: number): void {
    this.cleanupHandler?.(id)
    this.clients.get(id)?.dispose()
    this.clients.delete(id)
    this.listeners.delete(id)
    this.contexts.delete(id)
    this.trusted.delete(id)
  }
}

export function tick(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}
