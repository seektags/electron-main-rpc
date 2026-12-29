import { FunctionRegistry } from './callbacks/callback-registry.js'
import { RPCError, assertRPC, toRPCError } from './errors.js'
import { EventRegistry } from './events/event-registry.js'
import { setEventPublisher } from './events/event-publisher.js'
import { createRemoteFunction } from './functions/function-proxy.js'
import { createId } from './id.js'
import { ObjectRegistry, type ClassPolicy } from './objects/object-registry.js'
import { createRemoteObjectProxy } from './objects/object-proxy.js'
import type { MainTransport, RPCMessage, RPCRequest, RPCResponse, RPCTransportContext } from './protocol.js'
import { withTimeout } from './promise.js'
import { RPCSerializer } from './serialization/codec.js'
import type { RPCReference } from '../types/rpc.js'

export type ServiceExportKind = 'function' | 'class'
export type ServiceModule = Record<string, unknown>
export type ServiceExportMap = Record<string, ServiceExportKind>
export type ServiceDefinitions = Record<string, { module: ServiceModule; exports: ServiceExportMap }>

export interface MainDispatcherOptions {
  services: ServiceDefinitions
  transport: MainTransport
  classPolicies?: ReadonlyMap<string, ClassPolicy>
  timeout?: number
  debug?: boolean
}

interface PendingResponse {
  owner: string
  resolve: (response: RPCResponse) => void
  reject: (error: unknown) => void
}

export class MainDispatcher {
  readonly functions = new FunctionRegistry('main')
  readonly objects: ObjectRegistry
  readonly events: EventRegistry
  readonly serializer: RPCSerializer

  private readonly options: MainDispatcherOptions
  private readonly pending = new Map<string, PendingResponse>()
  private readonly rendererFunctions = new Map<string, WeakRef<(...args: any[]) => any>>()
  private readonly rendererObjects = new Map<string, WeakRef<object>>()
  private readonly functionFinalizer: FinalizationRegistry<{ key: string; id: string; owner: string }>
  private readonly objectFinalizer: FinalizationRegistry<{ key: string; id: string; owner: string }>
  private readonly timeout: number

  constructor(options: MainDispatcherOptions) {
    this.options = options
    this.timeout = options.timeout ?? 30_000
    this.objects = new ObjectRegistry('main', options.classPolicies)
    this.events = new EventRegistry(options.transport)
    this.serializer = new RPCSerializer('main', this.functions, this.objects, {
      createFunction: (reference, owner) => this.createRendererFunction(reference, owner),
      createObject: (reference, owner) => this.createRendererObject(reference, owner)
    })
    this.functionFinalizer = new FinalizationRegistry(({ key, id, owner }) => {
      if (this.rendererFunctions.get(key)?.deref()) return
      this.rendererFunctions.delete(key)
      void this.sendRequest(owner, { id: createId('release'), type: 'function.release', callbackId: id })
        .catch(() => {})
    })
    this.objectFinalizer = new FinalizationRegistry(({ key, id, owner }) => {
      if (this.rendererObjects.get(key)?.deref()) return
      this.rendererObjects.delete(key)
      void this.sendRequest(owner, { id: createId('release'), type: 'object.release', objectId: id })
        .catch(() => {})
    })
  }

  register(): this {
    this.options.transport.handleRequest((context, request) => this.dispatch(context, request))
    this.options.transport.handleResponse((context, response) => this.receiveResponse(context, response))
    this.options.transport.onCleanup(webContentsId => this.cleanup(webContentsId))
    setEventPublisher(this)
    return this
  }

  async dispatch(context: RPCTransportContext, request: RPCRequest): Promise<RPCResponse> {
    try {
      assertRPC(await this.options.transport.validate(context), 'Untrusted renderer origin or non-main frame', 'UNTRUSTED_RENDERER')
      const owner = String(context.webContentsId)
      const data = await withTimeout(this.execute(request, owner), this.timeout, `RPC request timed out: ${request.type}`)
      return { id: request.id, success: true, data }
    } catch (error) {
      if (this.options.debug) console.error(`[electron-main-rpc] ${request.type} failed`, error)
      return { id: request.id, success: false, error: toRPCError(error) }
    }
  }

  receiveResponse(context: RPCTransportContext, response: RPCResponse): void {
    const pending = this.pending.get(response.id)
    if (!pending) return
    this.pending.delete(response.id)
    if (pending.owner !== String(context.webContentsId)) {
      pending.reject(new RPCError('Callback response came from a different renderer', 'FUNCTION_ACCESS_DENIED'))
      return
    }
    pending.resolve(response)
  }

  publish(event: string, data: unknown, target?: number, except?: number) {
    return this.events.publish(event, data, target, except)
  }

  encodeEvent(data: unknown): unknown {
    return this.serializer.encodeEvent(data)
  }

  cleanup(webContentsId: number): void {
    const owner = String(webContentsId)
    this.objects.cleanup(owner)
    this.functions.cleanup(owner)
    this.events.cleanup(webContentsId)
    for (const [key] of this.rendererFunctions) if (key.startsWith(`${owner}:`)) this.rendererFunctions.delete(key)
    for (const [key] of this.rendererObjects) if (key.startsWith(`${owner}:`)) this.rendererObjects.delete(key)
    for (const [id, pending] of this.pending) {
      if (pending.owner !== owner) continue
      this.pending.delete(id)
      pending.reject(new RPCError('Renderer was closed or navigated away', 'RENDERER_DISPOSED'))
    }
  }

  stats(webContentsId?: number) {
    const owner = webContentsId === undefined ? undefined : String(webContentsId)
    return {
      objects: this.objects.size(owner),
      functions: this.functions.size(owner),
      events: this.events.count(),
      pendingCallbacks: this.pending.size
    }
  }

  private async execute(request: RPCRequest, owner: string): Promise<unknown> {
    const args = this.decodeArgs(request.args, owner)
    switch (request.type) {
      case 'call':
      case 'construct': {
        assertRPC(request.service && request.method, 'Service and method are required', 'INVALID_REQUEST')
        const service = this.options.services[request.service]
        assertRPC(service, `Unknown RPC service: ${request.service}`, 'SERVICE_NOT_FOUND')
        const kind = service.exports[request.method]
        assertRPC(kind, `Method is not exported or not allowed: ${request.service}.${request.method}`, 'METHOD_NOT_FOUND')
        const target = service.module[request.method]
        if (request.type === 'construct') {
          assertRPC(kind === 'class' && typeof target === 'function', 'RPC export is not a constructable class', 'INVALID_CONSTRUCTOR')
          return this.serializer.encode(Reflect.construct(target, args), { owner })
        }
        assertRPC(kind === 'function' && typeof target === 'function', 'RPC export is not callable', 'METHOD_NOT_FOUND')
        const result = await Reflect.apply(target, undefined, args)
        return this.serializer.encode(result, { owner })
      }
      case 'function.call': {
        assertRPC(request.callbackId, 'Function reference is required', 'INVALID_REQUEST')
        const fn = this.functions.resolve(request.callbackId, owner)
        return this.serializer.encode(await Reflect.apply(fn, undefined, args), { owner })
      }
      case 'function.release':
        assertRPC(request.callbackId, 'Function reference is required', 'INVALID_REQUEST')
        this.functions.release(request.callbackId, owner)
        return undefined
      case 'object.get': {
        const { id, property } = objectProperty(request)
        const result = this.objects.read(id, owner, property)
        return this.serializer.encode(await result, { owner }, typeof result === 'object' && result !== null)
      }
      case 'object.set': {
        const { id, property } = objectProperty(request)
        this.objects.set(id, owner, property, this.serializer.decode(request.value, { owner }))
        return undefined
      }
      case 'object.call': {
        const { id, property } = objectProperty(request)
        return this.serializer.encode(await this.objects.call(id, owner, property, args), { owner })
      }
      case 'object.has':
        return this.objects.has(required(request.objectId, 'Object reference'), owner, required(request.property, 'Property'))
      case 'object.keys':
        return this.objects.keys(required(request.objectId, 'Object reference'), owner)
      case 'object.release':
        this.objects.release(required(request.objectId, 'Object reference'), owner)
        return undefined
      case 'event.subscribe':
        this.events.subscribe(required(request.event, 'Event name'), Number(owner))
        return undefined
      case 'event.unsubscribe':
        this.events.unsubscribe(required(request.event, 'Event name'), Number(owner))
        return undefined
      case 'callback':
        throw new RPCError('Callback requests may only be sent from Main to Renderer', 'INVALID_REQUEST')
    }
  }

  private decodeArgs(args: unknown[] | undefined, owner: string): unknown[] {
    return (args ?? []).map(value => this.serializer.decode(value, { owner }))
  }

  private createRendererFunction(reference: RPCReference, owner: string): (...args: any[]) => any {
    const key = `${owner}:${reference.id}`
    const existing = this.rendererFunctions.get(key)?.deref()
    if (existing) return existing
    const proxy = createRemoteFunction(
      reference,
      async (id, args) => {
        const response = await this.sendRequest(owner, {
          id: createId('callback'), type: 'callback', callbackId: id,
          args: args.map(value => this.serializer.encode(value, { owner }))
        })
        return this.unwrapResponse(response, owner)
      },
      async id => { await this.sendRequest(owner, { id: createId('release'), type: 'function.release', callbackId: id }) },
      () => this.rendererFunctions.delete(key)
    )
    this.rendererFunctions.set(key, new WeakRef(proxy))
    this.functionFinalizer.register(proxy, { key, id: reference.id, owner })
    return proxy
  }

  private createRendererObject(reference: RPCReference, owner: string): object {
    const key = `${owner}:${reference.id}`
    const existing = this.rendererObjects.get(key)?.deref()
    if (existing) return existing
    const operations = {
      get: (id: string, property: string) => this.requestRenderer(owner, { type: 'object.get', objectId: id, property }),
      set: (id: string, property: string, value: unknown) => this.requestRenderer(owner, { type: 'object.set', objectId: id, property, value: this.serializer.encode(value, { owner }) }),
      call: (id: string, property: string, args: unknown[]) => this.requestRenderer(owner, { type: 'object.call', objectId: id, property, args: args.map(value => this.serializer.encode(value, { owner })) }),
      has: (id: string, property: string) => this.requestRenderer(owner, { type: 'object.has', objectId: id, property }) as Promise<boolean>,
      keys: (id: string) => this.requestRenderer(owner, { type: 'object.keys', objectId: id }) as Promise<string[]>,
      release: (id: string) => this.requestRenderer(owner, { type: 'object.release', objectId: id })
    }
    const proxy = createRemoteObjectProxy(reference, operations, () => this.rendererObjects.delete(key))
    this.rendererObjects.set(key, new WeakRef(proxy))
    this.objectFinalizer.register(proxy, { key, id: reference.id, owner })
    return proxy
  }

  private requestRenderer(owner: string, request: Omit<RPCRequest, 'id'>): Promise<unknown> {
    return this.sendRequest(owner, { ...request, id: createId('object') }).then(response => this.unwrapResponse(response, owner))
  }

  private sendRequest(owner: string, request: RPCRequest): Promise<RPCResponse> {
    const promise = new Promise<RPCResponse>((resolve, reject) => {
      this.pending.set(request.id, { owner, resolve, reject })
    })
    try {
      this.options.transport.send(Number(owner), { kind: 'request', request } satisfies RPCMessage)
    } catch (error) {
      this.pending.delete(request.id)
      return Promise.reject(error)
    }
    return withTimeout(promise, this.timeout, `Renderer callback timed out: ${request.callbackId ?? request.objectId ?? request.id}`)
  }

  private unwrapResponse(response: RPCResponse, owner: string): unknown {
    if (!response.success) throw RPCError.from(response.error!)
    return this.serializer.decode(response.data, { owner })
  }
}

function required(value: string | undefined, label: string): string {
  assertRPC(value, `${label} is required`, 'INVALID_REQUEST')
  return value
}

function objectProperty(request: RPCRequest): { id: string; property: string } {
  return { id: required(request.objectId, 'Object reference'), property: required(request.property, 'Property') }
}
