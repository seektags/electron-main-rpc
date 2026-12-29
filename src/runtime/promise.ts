import { RPCError } from './errors.js'

export function withTimeout<T>(promise: Promise<T>, timeout: number, message: string): Promise<T> {
  if (!Number.isFinite(timeout) || timeout <= 0) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RPCError(message, 'RPC_TIMEOUT')), timeout)
    promise.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) }
    )
  })
}

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
