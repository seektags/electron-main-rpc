import type { RPCReference } from '../../types/rpc.js'

export function createRemoteFunction(
  reference: RPCReference,
  invoke: (id: string, args: unknown[]) => Promise<unknown>,
  release: (id: string) => Promise<unknown>,
  onRelease: () => void
): (...args: any[]) => Promise<unknown> {
  let released = false
  const target = (...args: unknown[]) => {
    if (released) return Promise.reject(new Error(`Remote function was released: ${reference.id}`))
    return invoke(reference.id, args)
  }
  return new Proxy(target, {
    get(fn, property, receiver) {
      if (property === '$ref') return reference
      if (property === '$release') return async () => {
        if (released) return
        await release(reference.id)
        released = true
        onRelease()
      }
      if (property === 'then') return undefined
      if (property === Symbol.toStringTag) return 'RemoteFunction'
      return Reflect.get(fn, property, receiver)
    }
  }) as (...args: any[]) => Promise<unknown>
}
