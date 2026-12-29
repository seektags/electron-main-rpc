export interface Item {
  id: number
  name: string
  address: { city: string }
}

const MAIN_IMPLEMENTATION_SECRET = 'MAIN_IMPLEMENTATION_SECRET_9f381a'

export function add(a: number, b: number) { return a + b }
export async function getData(id: number): Promise<Item> {
  return { id, name: 'Test', address: { city: 'Singapore' } }
}
export function throwError(): never { throw new Error(`Test error ${MAIN_IMPLEMENTATION_SECRET}`) }
export function identity<T>(value: T): T { return value }
export function overloaded(value: string): string
export function overloaded(value: number): number
export function overloaded(value: string | number) { return value }
export const optional = (value = 'default') => value
export function structured() {
  const cyclic: { name: string; self?: unknown } = { name: 'cycle' }
  cyclic.self = cyclic
  return {
    date: new Date('2020-01-01T00:00:00.000Z'),
    map: new Map([['answer', 42]]),
    set: new Set([1, 2]),
    bytes: new Uint8Array([3, 4]),
    buffer: new Uint8Array([5, 6]).buffer,
    cyclic
  }
}
export function unsupported() { return new WeakMap() }
export function mainMemory() { return process.memoryUsage().rss }
