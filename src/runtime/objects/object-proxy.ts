import type { RPCReference } from '../../types/rpc.js'

export interface RemoteObjectOperations {
  get(id: string, property: string): Promise<unknown>
  set(id: string, property: string, value: unknown): Promise<unknown>
  call(id: string, property: string, args: unknown[]): Promise<unknown>
  has(id: string, property: string): Promise<boolean>
  keys(id: string): Promise<string[]>
  release(id: string): Promise<unknown>
}

const INTERNAL = new Set(['then', 'catch', 'finally', '$set', '$has', '$keys', '$release', '$ref'])

export function createRemoteObjectProxy(
  reference: RPCReference,
  operations: RemoteObjectOperations,
  onRelease: () => void = () => {}
): object {
  let released = false
  const id = reference.id
  const ensureAlive = () => {
    if (released) throw new Error(`Remote object was released: ${id}`)
  }

  const target = Object.create(null) as object
  return new Proxy(target, {
    get(_target, property) {
      if (property === 'then') return undefined
      if (property === '$ref') return reference
      if (property === '$release') return async () => {
        if (released) return
        await operations.release(id)
        released = true
        onRelease()
      }
      if (property === '$set') return async (key: string, value: unknown) => {
        ensureAlive()
        await operations.set(id, key, value)
      }
      if (property === '$has') return (key: string) => Promise.resolve().then(() => { ensureAlive(); return operations.has(id, key) })
      if (property === '$keys') return () => Promise.resolve().then(() => { ensureAlive(); return operations.keys(id) })
      if (property === Symbol.toStringTag) return 'RemoteObject'
      if (property === 'toJSON') return () => ({ $ref: reference })
      if (typeof property === 'symbol') return undefined
      if (property === 'constructor' || property === 'prototype' || property === '__proto__') return undefined
      return createPropertyAccessor(id, property, operations, ensureAlive)
    },
    set() { throw new Error('Remote assignment is asynchronous; use await object.$set(key, value)') },
    deleteProperty() { throw new Error('Remote property deletion is not supported') },
    ownKeys() { return [] },
    getOwnPropertyDescriptor() { return undefined }
  })
}

function createPropertyAccessor(
  id: string,
  property: string,
  operations: RemoteObjectOperations,
  ensureAlive: () => void,
  parent?: Promise<unknown>
): (...args: unknown[]) => unknown {
  const read = () => parent
    ? parent.then(value => (value as Record<string, unknown>)[property])
    : operations.get(id, property)

  const invoke = (...args: unknown[]) => {
    ensureAlive()
    if (parent) {
      return parent.then(value => {
        const method = (value as Record<string, unknown>)[property]
        if (typeof method !== 'function') throw new TypeError(`Remote property is not callable: ${property}`)
        return method.apply(value, args)
      })
    }
    return operations.call(id, property, args)
  }

  const target = (...args: unknown[]) => createPromiseAccessor(invoke(...args))
  return new Proxy(target, {
    apply(_target, _thisArg, args) { return createPromiseAccessor(Promise.resolve().then(() => invoke(...args))) },
    get(_target, nested) {
      if (nested === 'then') {
        return (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => {
          return Promise.resolve().then(read).then(onFulfilled, onRejected)
        }
      }
      if (nested === 'catch' || nested === 'finally') {
        return (...args: unknown[]) => {
          const promise = Promise.resolve().then(read)
          return (promise[nested] as (...args: unknown[]) => unknown)(...args)
        }
      }
      if (nested === '$ref') return parent ? undefined : { id, property }
      if (nested === '$set') return async (key: string, value: unknown) => {
        const object = await read()
        await (object as { $set(key: string, value: unknown): Promise<void> }).$set(key, value)
      }
      if (nested === '$has') return async (key: string) => {
        const object = await read()
        return (object as { $has(key: string): Promise<boolean> }).$has(key)
      }
      if (nested === '$keys') return async () => {
        const object = await read()
        return (object as { $keys(): Promise<string[]> }).$keys()
      }
      if (nested === '$release') return async () => {
        const object = await read()
        return (object as { $release(): Promise<void> }).$release()
      }
      if (nested === Symbol.toStringTag) return 'RemoteProperty'
      if (typeof nested === 'symbol') return undefined
      if (INTERNAL.has(nested) && !parent) return undefined
      return createPropertyAccessor(id, nested, operations, ensureAlive, Promise.resolve().then(read))
    }
  })
}

function createPromiseAccessor(value: unknown): unknown {
  const promise = Promise.resolve(value)
  return new Proxy(promise, {
    get(target, property, receiver) {
      if (property === 'then' || property === 'catch' || property === 'finally') {
        return (target[property] as (...args: unknown[]) => unknown).bind(target)
      }
      if (typeof property === 'symbol') return Reflect.get(target, property, receiver)
      return (target as unknown as Record<string, unknown>)[property]
    }
  })
}
