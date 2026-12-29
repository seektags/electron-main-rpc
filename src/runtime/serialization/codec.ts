import type { RPCReference } from '../../types/rpc.js'
import { RPCError } from '../errors.js'
import { isRPCReference } from '../protocol.js'
import type { FunctionRegistry } from '../callbacks/callback-registry.js'
import { ObjectRegistry, unsupportedNativeObject } from '../objects/object-registry.js'

export interface SerializationContext {
  owner: string
}

export interface RemoteFactories {
  createFunction(reference: RPCReference, owner: string): (...args: any[]) => any
  createObject(reference: RPCReference, owner: string): object
}

interface Analysis {
  cycle: boolean
  remote: boolean
}

export class RPCSerializer {
  constructor(
    private readonly side: 'main' | 'renderer',
    private readonly functions: FunctionRegistry,
    private readonly objects: ObjectRegistry,
    private readonly remote: RemoteFactories
  ) {}

  encode(value: unknown, context: SerializationContext, forceRemote = false): unknown {
    if (typeof value === 'function') return this.functions.register(value as (...args: any[]) => any, context.owner)
    if (value === null || typeof value !== 'object') return value
    if (unsupportedNativeObject(value)) {
      throw new RPCError(`Unsupported native object: ${value.constructor?.name ?? 'unknown'}. Use an explicit adapter.`, 'UNSUPPORTED_DATA')
    }
    if (forceRemote) return this.objects.register(value, context.owner)
    const analysis = this.analyze(value, new WeakSet(), new WeakSet())
    if (analysis.cycle && analysis.remote) return this.objects.register(value, context.owner)
    if (!analysis.remote) return value
    return this.encodeNested(value, context)
  }

  decode(value: unknown, context: SerializationContext, seen = new WeakMap<object, unknown>()): unknown {
    if (isRPCReference(value)) {
      if (value.owner === this.side) {
        return value.kind === 'function'
          ? this.functions.resolve(value.id, context.owner)
          : this.objects.resolve(value.id, context.owner)
      }
      return value.kind === 'function'
        ? this.remote.createFunction(value, context.owner)
        : this.remote.createObject(value, context.owner)
    }
    if (value === null || typeof value !== 'object') return value
    const previous = seen.get(value)
    if (previous !== undefined || seen.has(value)) return previous
    if (Array.isArray(value)) {
      const result: unknown[] = []
      seen.set(value, result)
      for (const item of value) result.push(this.decode(item, context, seen))
      return result
    }
    if (value instanceof Map) {
      const result = new Map()
      seen.set(value, result)
      for (const [key, item] of value) result.set(this.decode(key, context, seen), this.decode(item, context, seen))
      return result
    }
    if (value instanceof Set) {
      const result = new Set()
      seen.set(value, result)
      for (const item of value) result.add(this.decode(item, context, seen))
      return result
    }
    if (isCloneableLeaf(value)) return value
    if (isPlainObject(value)) {
      const result = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>
      seen.set(value, result)
      for (const [key, item] of Object.entries(value)) defineSafe(result, key, this.decode(item, context, seen))
      return result
    }
    return value
  }

  /** Events never expose new capabilities through reference descriptors. */
  encodeEvent(value: unknown): unknown {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'function' || typeof value === 'symbol') {
        throw new RPCError('Event payloads must be structured-clone data', 'UNSUPPORTED_EVENT_DATA')
      }
      return value
    }
    const analysis = this.analyze(value, new WeakSet(), new WeakSet())
    if (analysis.remote) throw new RPCError('Event payloads cannot contain functions or class instances', 'UNSUPPORTED_EVENT_DATA')
    return value
  }

  private encodeNested(value: unknown, context: SerializationContext): unknown {
    if (typeof value === 'function') return this.functions.register(value as (...args: any[]) => any, context.owner)
    if (value === null || typeof value !== 'object') return value
    if (unsupportedNativeObject(value)) throw new RPCError('Unsupported native object in RPC value', 'UNSUPPORTED_DATA')
    if (isCloneableLeaf(value)) return value
    if (Array.isArray(value)) return value.map(item => this.encodeNested(item, context))
    if (value instanceof Map) {
      return new Map([...value].map(([key, item]) => [this.encodeNested(key, context), this.encodeNested(item, context)]))
    }
    if (value instanceof Set) return new Set([...value].map(item => this.encodeNested(item, context)))
    if (isPlainObject(value)) {
      if (Object.values(value).some(item => typeof item === 'function')) return this.objects.register(value, context.owner)
      const result = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>
      for (const [key, item] of Object.entries(value)) defineSafe(result, key, this.encodeNested(item, context))
      return result
    }
    return this.objects.register(value, context.owner)
  }

  private analyze(value: object, visiting: WeakSet<object>, visited: WeakSet<object>): Analysis {
    if (visiting.has(value)) return { cycle: true, remote: false }
    if (visited.has(value)) return { cycle: false, remote: false }
    if (unsupportedNativeObject(value)) throw new RPCError(`Unsupported native object: ${value.constructor?.name ?? 'unknown'}`, 'UNSUPPORTED_DATA')
    if (!isPlainObject(value) && !Array.isArray(value) && !(value instanceof Map) && !(value instanceof Set) && !isCloneableLeaf(value)) {
      return { cycle: false, remote: true }
    }
    if (isCloneableLeaf(value)) return { cycle: false, remote: false }
    if (isPlainObject(value) && Object.values(value).some(item => typeof item === 'function')) {
      return { cycle: false, remote: true }
    }

    visiting.add(value)
    let cycle = false
    let remote = false
    const values: unknown[] = Array.isArray(value)
      ? value
      : value instanceof Map
        ? [...value].flat()
        : value instanceof Set
          ? [...value]
          : Object.values(value)
    for (const item of values) {
      if (typeof item === 'function') { remote = true; continue }
      if (typeof item === 'symbol') throw new RPCError('Symbol values cannot cross Electron IPC', 'UNSUPPORTED_DATA')
      if (item && typeof item === 'object') {
        const child = this.analyze(item, visiting, visited)
        cycle ||= child.cycle
        remote ||= child.remote
      }
    }
    visiting.delete(value)
    visited.add(value)
    return { cycle, remote }
  }
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isCloneableLeaf(value: object): boolean {
  return value instanceof Date
    || value instanceof RegExp
    || value instanceof Error
    || value instanceof ArrayBuffer
    || ArrayBuffer.isView(value)
}

function defineSafe(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true })
}
