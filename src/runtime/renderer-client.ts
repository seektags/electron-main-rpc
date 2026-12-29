import type { EventListener, EventName, EventPayload } from '../types/events.js'
import type { RPCReference, Unsubscribe } from '../types/rpc.js'
import { FunctionRegistry } from './callbacks/callback-registry.js'
import { RPCError, toRPCError } from './errors.js'
import { createRemoteFunction } from './functions/function-proxy.js'
import { createId } from './id.js'
import { ObjectRegistry } from './objects/object-registry.js'
import { createRemoteObjectProxy } from './objects/object-proxy.js'
import { BRIDGE_KEY, type RPCBridge, type RPCMessage, type RPCRequest, type RPCResponse } from './protocol.js'
import { withTimeout } from './promise.js'
import { RPCSerializer } from './serialization/codec.js'

export interface RendererClientOptions {
  bridge?: RPCBridge
  timeout?: number
  debug?: boolean
}

export class RendererClient {
  readonly functions = new FunctionRegistry('renderer')
  readonly objects = new ObjectRegistry('renderer')
  readonly serializer: RPCSerializer

  private readonly bridge: RPCBridge
  private readonly timeout: number
  private readonly debug: boolean
  private readonly listeners = new Map<string, Set<(data: any) => void>>()
  private readonly mainFunctions = new Map<string, WeakRef<(...args: any[]) => any>>()
  private readonly mainObjects = new Map<string, WeakRef<object>>()
  private readonly functionFinalizer: FinalizationRegistry<{ key: string; id: string }>
  private readonly objectFinalizer: FinalizationRegistry<{ key: string; id: string }>
  private readonly removeBridgeListener: () => void

  constructor(options: RendererClientOptions = {}) {
    this.bridge = options.bridge ?? getBridge()
    this.timeout = options.timeout ?? 30_000
    this.debug = options.debug ?? false
    this.serializer = new RPCSerializer('renderer', this.functions, this.objects, {
      createFunction: reference => this.createMainFunction(reference),
      createObject: reference => this.createMainObject(reference)
    })
    this.functionFinalizer = new FinalizationRegistry(({ key, id }) => {
      if (this.mainFunctions.get(key)?.deref()) return
      this.mainFunctions.delete(key)
      void this.request({ type: 'function.release', callbackId: id }).catch(() => {})
    })
    this.objectFinalizer = new FinalizationRegistry(({ key, id }) => {
      if (this.mainObjects.get(key)?.deref()) return
      this.mainObjects.delete(key)
      void this.request({ type: 'object.release', objectId: id }).catch(() => {})
    })
    this.removeBridgeListener = this.bridge.on(message => this.receive(message))
  }

  call<T>(service: string, method: string, args: unknown[] = []): Promise<T> {
    return this.request<T>({ type: 'call', service, method, args })
  }

  construct<T>(service: string, method: string, args: unknown[] = []): Promise<T> {
    return this.request<T>({ type: 'construct', service, method, args })
  }

  subscribe<K extends EventName>(event: K, listener: EventListener<K>): Unsubscribe {
    let listeners = this.listeners.get(event)
    const first = !listeners?.size
    if (!listeners) {
      listeners = new Set()
      this.listeners.set(event, listeners)
    }
    listeners.add(listener as (data: any) => void)
    let active = true
    let ready: Promise<void>
    if (first) {
      ready = this.request({ type: 'event.subscribe', event }).then(() => undefined).catch(error => {
        listeners.delete(listener as (data: any) => void)
        if (listeners.size === 0) this.listeners.delete(event)
        throw error
      })
      ready.catch(() => {})
    } else {
      ready = Promise.resolve()
    }

    const unsubscribe = (async () => {
      if (!active) return
      active = false
      const current = this.listeners.get(event)
      current?.delete(listener as (data: any) => void)
      if (current?.size === 0) {
        this.listeners.delete(event)
        await ready.catch(() => {})
        await this.request({ type: 'event.unsubscribe', event })
      }
    }) as Unsubscribe
    Object.defineProperty(unsubscribe, 'ready', { value: ready, enumerable: true })
    return unsubscribe
  }

  dispose(): void {
    this.removeBridgeListener()
    this.listeners.clear()
  }

  stats() {
    return { functions: this.functions.size(), objects: this.objects.size(), events: this.listeners.size }
  }

  private async request<T = unknown>(input: Omit<RPCRequest, 'id'>): Promise<T> {
    const request: RPCRequest = { ...input, id: createId('request') }
    if (request.args) request.args = request.args.map(value => this.serializer.encode(value, { owner: 'main' }))
    let response: RPCResponse
    try {
      response = await withTimeout(Promise.resolve(this.bridge.invoke(request)), this.timeout, `RPC request timed out: ${request.type}`)
    } catch (error) {
      throw error instanceof RPCError ? error : new RPCError(`RPC transport failed: ${String(error)}`, 'RPC_TRANSPORT_ERROR', { cause: error })
    }
    if (!response || response.id !== request.id) throw new RPCError('Invalid RPC response identifier', 'INVALID_RESPONSE')
    if (!response.success) throw RPCError.from(response.error ?? { name: 'Error', message: 'Unknown Main error', code: 'RPC_ERROR' })
    return this.serializer.decode(response.data, { owner: 'main' }) as T
  }

  private receive(message: RPCMessage): void {
    if (message.kind === 'event') {
      const listeners = [...(this.listeners.get(message.event) ?? [])]
      for (const listener of listeners) {
        try { listener(message.data) } catch (error) {
          console.error('[electron-main-rpc] isolated event listener error', error)
        }
      }
      return
    }
    void this.executeRendererRequest(message.request).then(response => {
      try { this.bridge.respond(response) } catch (error) {
        if (this.debug) console.error('[electron-main-rpc] failed to respond to Main', error)
      }
    })
  }

  private async executeRendererRequest(request: RPCRequest): Promise<RPCResponse> {
    try {
      const owner = 'main'
      const args = (request.args ?? []).map(value => this.serializer.decode(value, { owner }))
      let data: unknown
      switch (request.type) {
        case 'callback': {
          if (!request.callbackId) throw new RPCError('Callback reference is required', 'INVALID_REQUEST')
          const fn = this.functions.resolve(request.callbackId, owner)
          data = this.serializer.encode(await Reflect.apply(fn, undefined, args), { owner })
          break
        }
        case 'function.release':
          if (!request.callbackId) throw new RPCError('Function reference is required', 'INVALID_REQUEST')
          this.functions.release(request.callbackId, owner)
          break
        case 'object.get': {
          const id = required(request.objectId, 'Object reference')
          const property = required(request.property, 'Property')
          const result = this.objects.read(id, owner, property)
          data = this.serializer.encode(await result, { owner }, typeof result === 'object' && result !== null)
          break
        }
        case 'object.set': {
          this.objects.set(required(request.objectId, 'Object reference'), owner, required(request.property, 'Property'), this.serializer.decode(request.value, { owner }))
          break
        }
        case 'object.call': {
          data = this.serializer.encode(await this.objects.call(required(request.objectId, 'Object reference'), owner, required(request.property, 'Property'), args), { owner })
          break
        }
        case 'object.has':
          data = this.objects.has(required(request.objectId, 'Object reference'), owner, required(request.property, 'Property'))
          break
        case 'object.keys':
          data = this.objects.keys(required(request.objectId, 'Object reference'), owner)
          break
        case 'object.release':
          this.objects.release(required(request.objectId, 'Object reference'), owner)
          break
        default:
          throw new RPCError(`Renderer cannot handle RPC request: ${request.type}`, 'INVALID_REQUEST')
      }
      return { id: request.id, success: true, data }
    } catch (error) {
      if (this.debug) console.error('[electron-main-rpc] callback failed', error)
      return { id: request.id, success: false, error: toRPCError(error, 'CALLBACK_ERROR') }
    }
  }

  private createMainFunction(reference: RPCReference): (...args: any[]) => any {
    const key = reference.id
    const existing = this.mainFunctions.get(key)?.deref()
    if (existing) return existing
    const proxy = createRemoteFunction(
      reference,
      (id, args) => this.request({ type: 'function.call', callbackId: id, args }),
      id => this.request({ type: 'function.release', callbackId: id }),
      () => this.mainFunctions.delete(key)
    )
    this.mainFunctions.set(key, new WeakRef(proxy))
    this.functionFinalizer.register(proxy, { key, id: reference.id })
    return proxy
  }

  private createMainObject(reference: RPCReference): object {
    const key = reference.id
    const existing = this.mainObjects.get(key)?.deref()
    if (existing) return existing
    const operations = {
      get: (id: string, property: string) => this.request({ type: 'object.get', objectId: id, property }),
      set: (id: string, property: string, value: unknown) => this.request({ type: 'object.set', objectId: id, property, value }),
      call: (id: string, property: string, args: unknown[]) => this.request({ type: 'object.call', objectId: id, property, args }),
      has: (id: string, property: string) => this.request<boolean>({ type: 'object.has', objectId: id, property }),
      keys: (id: string) => this.request<string[]>({ type: 'object.keys', objectId: id }),
      release: (id: string) => this.request({ type: 'object.release', objectId: id })
    }
    const proxy = createRemoteObjectProxy(reference, operations, () => this.mainObjects.delete(key))
    this.mainObjects.set(key, new WeakRef(proxy))
    this.objectFinalizer.register(proxy, { key, id: reference.id })
    return proxy
  }
}

function required(value: string | undefined, label: string): string {
  if (!value) throw new RPCError(`${label} is required`, 'INVALID_REQUEST')
  return value
}

// Package entries can be bundled independently, so module-local state would create
// multiple clients that all answer the same Main requests on one bridge.
const DEFAULT_CLIENT_KEY = Symbol.for('electron-main-rpc.default-client')
const defaultClientScope = globalThis as typeof globalThis & {
  [key: symbol]: RendererClient | undefined
}

export function getRendererClient(): RendererClient {
  return defaultClientScope[DEFAULT_CLIENT_KEY] ??= new RendererClient()
}

export function setRendererClient(client: RendererClient | undefined): void {
  defaultClientScope[DEFAULT_CLIENT_KEY]?.dispose()
  defaultClientScope[DEFAULT_CLIENT_KEY] = client
}

export function createServiceFunction<T extends (...args: any[]) => any>(service: string, method: string): T {
  return ((...args: unknown[]) => getRendererClient().call(service, method, args)) as T
}

export function createConstructorProxy(service: string, method: string): abstract new (...args: any[]) => any {
  return class {
    constructor(...args: unknown[]) {
      const client = getRendererClient()
      const pending = client.construct<Record<string, any>>(service, method, args)
      const ready = <T>(operation: (object: Record<string, any>) => T): Promise<Awaited<T>> =>
        pending.then(object => operation(object)) as Promise<Awaited<T>>
      const reference: RPCReference = {
        __rpc_reference__: true,
        id: `pending:${createId('constructor')}`,
        kind: 'object',
        owner: 'main'
      }
      return createRemoteObjectProxy(reference, {
        get: (_id, property) => ready(object => object[property]),
        set: (_id, property, value) => ready(object => object.$set(property, value)),
        call: (_id, property, args) => ready(object => object[property](...args)),
        has: (_id, property) => ready(object => object.$has(property)),
        keys: () => ready(object => object.$keys()),
        release: () => ready(object => object.$release())
      })
    }
  }
}

export function subscribe<K extends EventName>(event: K, listener: (data: EventPayload<K>) => void): Unsubscribe {
  return getRendererClient().subscribe(event, listener)
}

export function getBridge(): RPCBridge {
  const bridge = (globalThis as Record<string, unknown>)[BRIDGE_KEY]
  if (!bridge) throw new RPCError('Preload RPC Bridge is not initialized. Build Main and Preload with electronRPC().', 'PRELOAD_NOT_INITIALIZED')
  return bridge as RPCBridge
}
