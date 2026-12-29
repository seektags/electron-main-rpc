import type { RPCReference } from '../../types/rpc.js'
import { RPCError, assertRPC } from '../errors.js'
import { createId } from '../id.js'

export interface ClassPolicy {
  properties: ReadonlySet<string>
  private: ReadonlySet<string>
}

export interface RemoteObjectEntry {
  id: string
  instance: object
  owner: string
  refCount: number
  createdAt: number
}

const DANGEROUS = new Set(['constructor', 'prototype', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__'])

export class ObjectRegistry {
  private readonly entries = new Map<string, RemoteObjectEntry>()
  private readonly identities = new WeakMap<object, Map<string, string>>()

  constructor(
    private readonly side: 'main' | 'renderer' = 'main',
    private readonly policies: ReadonlyMap<string, ClassPolicy> = new Map()
  ) {}

  register(instance: object, owner: string): RPCReference {
    let owners = this.identities.get(instance)
    if (!owners) {
      owners = new Map()
      this.identities.set(instance, owners)
    }
    const existing = owners.get(owner)
    if (existing) {
      const entry = this.entries.get(existing)
      if (entry) return this.reference(entry)
    }
    const id = createId('object')
    const entry: RemoteObjectEntry = { id, instance, owner, refCount: 1, createdAt: Date.now() }
    this.entries.set(id, entry)
    owners.set(owner, id)
    return this.reference(entry)
  }

  get(id: string, owner: string): RemoteObjectEntry {
    const entry = this.entries.get(id)
    assertRPC(entry, `Remote object does not exist or was released: ${id}`, 'OBJECT_NOT_FOUND')
    assertRPC(entry.owner === owner, `Remote object ${id} belongs to another renderer`, 'OBJECT_ACCESS_DENIED')
    return entry
  }

  resolve(id: string, owner: string): object {
    return this.get(id, owner).instance
  }

  read(id: string, owner: string, property: string): unknown {
    const instance = this.resolve(id, owner) as Record<string, unknown>
    this.assertProperty(instance, property, false)
    assertRPC(property in instance, `Remote property does not exist: ${property}`, 'PROPERTY_NOT_FOUND')
    return Reflect.get(instance, property, instance)
  }

  set(id: string, owner: string, property: string, value: unknown): void {
    const instance = this.resolve(id, owner) as Record<string, unknown>
    this.assertProperty(instance, property, true)
    const success = Reflect.set(instance, property, value, instance)
    assertRPC(success, `Remote property is read-only or its setter rejected the value: ${property}`, 'PROPERTY_SET_FAILED')
  }

  call(id: string, owner: string, property: string, args: unknown[]): unknown {
    const instance = this.resolve(id, owner) as Record<string, unknown>
    this.assertProperty(instance, property, false)
    const method = Reflect.get(instance, property, instance)
    assertRPC(typeof method === 'function', `Remote property is not callable: ${property}`, 'METHOD_NOT_FOUND')
    return Reflect.apply(method, instance, args)
  }

  has(id: string, owner: string, property: string): boolean {
    const instance = this.resolve(id, owner)
    this.assertSafeName(property)
    return property in instance && this.isAllowed(instance, property, false)
  }

  keys(id: string, owner: string): string[] {
    const instance = this.resolve(id, owner)
    const names = new Set<string>()
    let current: object | null = instance
    while (current && current !== Object.prototype && current !== Function.prototype) {
      for (const key of Object.getOwnPropertyNames(current)) {
        if (this.isAllowed(instance, key, false)) names.add(key)
      }
      current = Object.getPrototypeOf(current) as object | null
    }
    return [...names]
  }

  release(id: string, owner: string): void {
    const entry = this.get(id, owner)
    entry.refCount -= 1
    if (entry.refCount > 0) return
    this.entries.delete(id)
    const owners = this.identities.get(entry.instance)
    owners?.delete(owner)
    if (owners?.size === 0) this.identities.delete(entry.instance)
  }

  cleanup(owner: string): number {
    let count = 0
    for (const entry of [...this.entries.values()]) {
      if (entry.owner !== owner) continue
      this.entries.delete(entry.id)
      const owners = this.identities.get(entry.instance)
      owners?.delete(owner)
      if (owners?.size === 0) this.identities.delete(entry.instance)
      count++
    }
    return count
  }

  size(owner?: string): number {
    if (owner === undefined) return this.entries.size
    return [...this.entries.values()].filter(entry => entry.owner === owner).length
  }

  private reference(entry: RemoteObjectEntry): RPCReference {
    return { __rpc_reference__: true, id: entry.id, kind: 'object', owner: this.side }
  }

  private assertSafeName(property: string): void {
    assertRPC(typeof property === 'string' && property.length > 0, 'A remote property name is required', 'INVALID_PROPERTY')
    assertRPC(!DANGEROUS.has(property), `Access to dangerous remote property is denied: ${property}`, 'PROPERTY_ACCESS_DENIED')
  }

  private assertProperty(instance: object, property: string, write: boolean): void {
    this.assertSafeName(property)
    assertRPC(this.isAllowed(instance, property, write), `Access to remote property is denied: ${property}`, 'PROPERTY_ACCESS_DENIED')
  }

  private isAllowed(instance: object, property: string, write: boolean): boolean {
    if (DANGEROUS.has(property)) return false
    const chain: object[] = []
    let current: object | null = instance
    while (current && current !== Object.prototype) {
      chain.push(current)
      current = Object.getPrototypeOf(current) as object | null
    }
    const policies = chain.map(item => this.policies.get(item.constructor?.name)).filter((item): item is ClassPolicy => !!item)
    if (policies.some(policy => policy.private.has(property))) return false

    const own = Object.getOwnPropertyDescriptor(instance, property)
    const plain = Object.getPrototypeOf(instance) === Object.prototype || Object.getPrototypeOf(instance) === null
    if (own) {
      if (plain) return true
      if (policies.length === 0) return false
      if (!policies.some(policy => policy.properties.has(property))) return false
    }

    if (write && own && !own.set && own.writable === false) return false
    return own !== undefined || chain.slice(1).some(item => Object.getOwnPropertyDescriptor(item, property) !== undefined)
  }
}

export function unsupportedNativeObject(value: object): boolean {
  const name = value.constructor?.name
  if (['WeakMap', 'WeakSet', 'Promise', 'BrowserWindow', 'WebContents', 'WebFrameMain', 'Session', 'App'].includes(name)) return true
  return typeof (value as { pipe?: unknown }).pipe === 'function'
    && (typeof (value as { read?: unknown }).read === 'function' || typeof (value as { write?: unknown }).write === 'function')
}

export function assertSafeObjectValue(value: unknown): void {
  if (typeof value === 'symbol') throw new RPCError('Symbol values cannot cross Electron IPC', 'UNSUPPORTED_DATA')
  if (typeof value === 'bigint') throw new RPCError('BigInt transport depends on the Electron structured-clone version', 'UNSUPPORTED_DATA')
}
