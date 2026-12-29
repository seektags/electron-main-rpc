import { describe, expect, it } from 'vitest'
import type { ServiceDefinitions } from '../src/runtime/main-dispatcher.js'
import { RPCError } from '../src/runtime/errors.js'
import type { ClassPolicy } from '../src/runtime/objects/object-registry.js'
import { MemoryRPCNetwork, tick } from './helpers/memory-rpc.js'

class BaseCounter {
  get description() { return 'counter' }
}

class Counter extends BaseCounter {
  #count: number
  private secret = 'hidden'
  value = 0
  address = { city: 'Singapore' }
  constructor(initial = 0) { super(); this.#count = initial; this.value = initial }
  increment() { this.#count++; this.value++; return this.#count }
  get count() { return this.#count }
  get label() { return `count:${this.#count}` }
  set label(value: string) { this.#count = Number(value.split(':')[1]) }
  nested() { return this.address }
}

const shared = new Counter(5)
const services: ServiceDefinitions = {
  test: {
    module: {
      add: (a: number, b: number) => a + b,
      data: () => ({ date: new Date('2020-01-01'), map: new Map([['x', 1]]), set: new Set([1, 2]), bytes: new Uint8Array([1, 2]) }),
      fail: () => { throw new Error('Test error') },
      execute: async (callback: (value: number) => Promise<number> | number) => (await callback(100)) * 2,
      nested: async (callback: () => Promise<number>) => callback(),
      callbackError: async (callback: () => unknown) => callback(),
      createHandler: () => (value: number) => value * 2,
      createCounter: (initial = 0) => new Counter(initial),
      shared: () => shared,
      weak: () => new WeakMap(),
      never: () => new Promise(() => {})
    },
    exports: {
      add: 'function', data: 'function', fail: 'function', execute: 'function', nested: 'function', callbackError: 'function',
      createHandler: 'function', createCounter: 'function', shared: 'function', weak: 'function', never: 'function'
    }
  }
}

const policies = new Map<string, ClassPolicy>([
  ['BaseCounter', { properties: new Set(['description']), private: new Set() }],
  ['Counter', { properties: new Set(['value', 'address', 'increment', 'count', 'label']), private: new Set(['secret'])}]
])

function setup(timeout = 1000) {
  const network = new MemoryRPCNetwork()
  const main = network.createMain({ services, classPolicies: policies, timeout })
  const renderer = network.createRenderer(1, timeout)
  return { network, main, renderer }
}

describe('basic RPC', () => {
  it('calls sync/async functions and propagates errors', async () => {
    const { renderer } = setup()
    await expect(renderer.call('test', 'add', [1, 2])).resolves.toBe(3)
    const data = await renderer.call<any>('test', 'data')
    expect(data.date).toBeInstanceOf(Date)
    expect(data.map.get('x')).toBe(1)
    expect(data.set.has(2)).toBe(true)
    expect(data.bytes).toBeInstanceOf(Uint8Array)
    await expect(renderer.call('test', 'fail')).rejects.toThrow('Test error')
    await expect(renderer.call('missing', 'add')).rejects.toMatchObject({ code: 'SERVICE_NOT_FOUND' })
    await expect(renderer.call('test', 'missing')).rejects.toMatchObject({ code: 'METHOD_NOT_FOUND' })
  })

  it('enforces request timeout', async () => {
    const { renderer } = setup(20)
    await expect(renderer.call('test', 'never')).rejects.toMatchObject({ code: 'RPC_TIMEOUT' })
  })
})

describe('bidirectional functions', () => {
  it('supports async callbacks, return values and nested RPC', async () => {
    const { renderer } = setup()
    const result = await renderer.call('test', 'execute', [async (value: number) => value + 50])
    expect(result).toBe(300)
    const nested = await renderer.call('test', 'nested', [() => renderer.call('test', 'add', [20, 22])])
    expect(nested).toBe(42)
  })

  it('propagates callback errors and reuses function identities', async () => {
    const { renderer } = setup()
    const callback = (value: number) => value + 1
    await renderer.call('test', 'execute', [callback])
    await renderer.call('test', 'execute', [callback])
    expect(renderer.functions.size()).toBe(1)
    await expect(renderer.call('test', 'callbackError', [() => { throw new Error('callback boom') }])).rejects.toThrow('callback boom')
  })

  it('calls Main functions returned to Renderer', async () => {
    const { renderer } = setup()
    const handler = await renderer.call<(...args: number[]) => Promise<number>>('test', 'createHandler')
    await expect(handler(10)).resolves.toBe(20)
    await (handler as any).$release()
    await expect(handler(10)).rejects.toThrow('released')
  })
})

describe('remote objects', () => {
  it('keeps methods, this, getters, setters and nested state in Main', async () => {
    const { renderer } = setup()
    const counter = await renderer.call<any>('test', 'createCounter', [10])
    await expect(counter.increment()).resolves.toBe(11)
    await expect(counter.increment()).resolves.toBe(12)
    await expect(counter.count).resolves.toBe(12)
    await expect(counter.value).resolves.toBe(12)
    await expect(counter.description).resolves.toBe('counter')
    await expect(counter.label).resolves.toBe('count:12')
    await counter.$set('label', 'count:30')
    await expect(counter.count).resolves.toBe(30)
    await counter.$set('value', 31)
    await expect(counter.value).resolves.toBe(31)
    await expect(counter.address.city).resolves.toBe('Singapore')
    await counter.address.$set('city', 'Tokyo')
    await expect(counter.address.city).resolves.toBe('Tokyo')
    await expect(counter.$has('value')).resolves.toBe(true)
    expect(await counter.$keys()).toContain('increment')
    await expect(counter.$has('secret')).resolves.toBe(false)
    await expect(counter.secret).rejects.toMatchObject({ code: 'PROPERTY_ACCESS_DENIED' })
  })

  it('preserves identity per renderer and releases references', async () => {
    const { renderer, main } = setup()
    const first = await renderer.call<any>('test', 'shared')
    const second = await renderer.call<any>('test', 'shared')
    expect(first).toBe(second)
    expect(first.$ref.id).toBe(second.$ref.id)
    expect(main.objects.size('1')).toBe(1)
    await first.$release()
    expect(main.objects.size('1')).toBe(0)
    await expect(first.increment()).rejects.toThrow('released')
  })

  it('rejects cross-window access, dangerous properties and unsupported objects', async () => {
    const { network, renderer } = setup()
    const second = network.createRenderer(2)
    const counter = await renderer.call<any>('test', 'createCounter')
    await expect(second.call('test', 'add', [1, 2])).resolves.toBe(3)
    await expect(network.rawInvoke(2, { type: 'object.get', objectId: counter.$ref.id, property: 'count' })).rejects.toThrow('another renderer')
    await expect(network.rawInvoke(1, { type: 'object.get', objectId: counter.$ref.id, property: 'constructor' })).rejects.toThrow('denied')
    await expect(renderer.call('test', 'weak')).rejects.toMatchObject({ code: 'UNSUPPORTED_DATA' })
  })

  it('cleans only the closed window resources', async () => {
    const { network, main, renderer } = setup()
    const second = network.createRenderer(2)
    await renderer.call('test', 'createCounter')
    await second.call('test', 'createCounter')
    expect(main.objects.size()).toBe(2)
    network.close(1)
    expect(main.objects.size('1')).toBe(0)
    expect(main.objects.size('2')).toBe(1)
    await expect(second.call('test', 'add', [2, 3])).resolves.toBe(5)
  })
})

describe('events and security', () => {
  it('fans out, targets, excludes and unsubscribes', async () => {
    const { network, main, renderer } = setup()
    const second = network.createRenderer(2)
    const first: number[] = []
    const other: number[] = []
    const sub1 = renderer.subscribe('progress', value => first.push(value as number))
    const sub2 = renderer.subscribe('progress', value => first.push((value as number) * 10))
    const sub3 = second.subscribe('progress', value => other.push(value as number))
    await Promise.all([sub1.ready, sub2.ready, sub3.ready])
    main.events.publish('progress', 1)
    await tick()
    expect(first).toEqual([1, 10])
    expect(other).toEqual([1])
    main.events.publish('progress', 2, 2)
    await tick()
    expect(first).toEqual([1, 10])
    expect(other).toEqual([1, 2])
    main.events.publish('progress', 3, undefined, 1)
    await tick()
    expect(first).toEqual([1, 10])
    expect(other).toEqual([1, 2, 3])
    await sub1()
    main.events.publish('progress', 4)
    await tick()
    expect(first).toEqual([1, 10, 40])
    await sub2(); await sub3()
    expect(main.events.count()).toBe(0)
  })

  it('isolates listener exceptions and rejects untrusted sources', async () => {
    const { network, main, renderer } = setup()
    const values: number[] = []
    const subscription = renderer.subscribe('safe', value => values.push(value as number))
    renderer.subscribe('safe', () => { throw new Error('listener error') })
    await subscription.ready
    main.events.publish('safe', 1)
    await tick()
    expect(values).toEqual([1])
    network.trusted.delete(1)
    await expect(renderer.call('test', 'add', [1, 2])).rejects.toMatchObject({ code: 'UNTRUSTED_RENDERER' })
  })

  it('cleans subscriptions when a window closes', async () => {
    const { network, main, renderer } = setup()
    const subscription = renderer.subscribe('close', () => {})
    await subscription.ready
    expect(main.events.count('close')).toBe(1)
    network.close(1)
    expect(main.events.count('close')).toBe(0)
    expect(() => main.events.publish('close', 1)).not.toThrow()
  })
})

describe('error identity', () => {
  it('returns a rich RPCError', async () => {
    const { renderer } = setup()
    const error = await renderer.call('test', 'fail').catch(value => value) as RPCError
    expect(error).toBeInstanceOf(RPCError)
    expect(error.stack).toContain('Test error')
  })
})
