import type { RPCReference } from '../types/rpc.js'

export type RPCRequestType =
  | 'call'
  | 'construct'
  | 'function.call'
  | 'function.release'
  | 'callback'
  | 'object.get'
  | 'object.set'
  | 'object.call'
  | 'object.has'
  | 'object.keys'
  | 'object.release'
  | 'event.subscribe'
  | 'event.unsubscribe'

export interface RPCRequest {
  id: string
  type: RPCRequestType
  service?: string
  method?: string
  objectId?: string
  callbackId?: string
  property?: string
  args?: unknown[]
  value?: unknown
  event?: string
}

export interface RPCErrorData {
  name: string
  message: string
  stack?: string
  code?: string
}

export interface RPCResponse {
  id: string
  success: boolean
  data?: unknown
  error?: RPCErrorData
}

export type RPCMessage =
  | { kind: 'request'; request: RPCRequest }
  | { kind: 'event'; event: string; data: unknown }

export interface RPCBridge {
  invoke(request: RPCRequest): Promise<RPCResponse>
  respond(response: RPCResponse): void
  on(listener: (message: RPCMessage) => void): () => void
}

export interface RPCTransportContext {
  webContentsId: number
}

export interface MainTransport {
  handleRequest(handler: (context: RPCTransportContext, request: RPCRequest) => Promise<RPCResponse>): void
  handleResponse(handler: (context: RPCTransportContext, response: RPCResponse) => void): void
  send(webContentsId: number, message: RPCMessage): void
  validate(context: RPCTransportContext): boolean | Promise<boolean>
  onCleanup(listener: (webContentsId: number) => void): void
}

export const BRIDGE_KEY = '__electronMainRPC__'

export function isRPCReference(value: unknown): value is RPCReference {
  if (!value || typeof value !== 'object') return false
  const ref = value as Partial<RPCReference>
  return ref.__rpc_reference__ === true
    && typeof ref.id === 'string'
    && (ref.kind === 'function' || ref.kind === 'object')
    && (ref.owner === 'main' || ref.owner === 'renderer')
}
