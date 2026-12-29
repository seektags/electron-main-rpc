import { add, getData, identity, mainMemory, optional, overloaded, structured, throwError, unsupported } from '@main/services/basic'
import { callbackError, createHandler, execute, multiple, nested } from '@main/services/callbacks'
import { createItemManager, createUser, getShared, ItemManager, RemoteCounter } from '@main/services/objects'
import { emitExceptFirst, emitGlobal, emitToFirst, finishSecond, getFirstObjectId, markSecondReady, recordSecondEvent, setFirstObjectId, waitForFinish, waitForSecond, waitForSecondEvents } from '@main/services/events'
import { hotValue } from '@main/services/hot'
import { subscribe } from 'electron-main-rpc/events'
import type { RPCBridge } from 'electron-main-rpc/runtime/renderer'

interface TestResult { name: string; pass: boolean; error?: string; metrics?: unknown }
const tests: TestResult[] = []
const role = new URLSearchParams(location.search).get('role') ?? 'first'
const status = document.querySelector('#status')!

async function test(name: string, run: () => unknown | Promise<unknown>) {
  try {
    const metrics = await run()
    tests.push({ name, pass: true, ...(metrics && typeof metrics === 'object' ? { metrics } : {}) })
  }
  catch (error) { tests.push({ name, pass: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }) }
}
function assert(value: unknown, message = 'Assertion failed'): asserts value { if (!value) throw new Error(message) }
function equal(actual: unknown, expected: unknown, message?: string) { assert(Object.is(actual, expected), message ?? `Expected ${String(expected)}, received ${String(actual)}`) }
async function rejects(run: () => unknown, includes?: string) {
  try { await run() } catch (error) { if (includes) assert(String(error).includes(includes), `${String(error)} does not include ${includes}`); return }
  throw new Error('Expected rejection')
}

async function firstWindow() {
  await test('event-first initialization does not race callback responses', async () => {
    const subscription = subscribe('integration:event', () => {})
    await subscription.ready
    try {
      equal(await execute(async value => value + 50), 300)
    } finally {
      await subscription()
    }
  })
  await test('basic sync function returns Promise result', async () => equal(await add(1, 2), 3))
  await test('async typed object', async () => {
    const data = await getData(1)
    equal(data.name, 'Test'); equal(data.address.city, 'Singapore')
  })
  await test('generic overload and optional functions', async () => {
    equal(await identity('typed'), 'typed'); equal(await overloaded(4), 4); equal(await overloaded('x'), 'x'); equal(await optional(), 'default')
  })
  await test('Main error propagation', async () => rejects(() => throwError(), 'Test error'))
  await test('structured clone and cyclic data', async () => {
    const data = await structured()
    assert(data.date instanceof Date); equal(data.map.get('answer'), 42); assert(data.set.has(2)); assert(data.bytes instanceof Uint8Array)
    equal(data.cyclic.self, data.cyclic)
  })
  await test('unsupported native data reports an error', async () => rejects(() => unsupported(), 'Unsupported native object'))
  await test('RPC latency and object lifecycle memory', async () => {
    const callCount = 200
    const started = performance.now()
    for (let index = 0; index < callCount; index++) equal(await add(index, 1), index + 1)
    const averageRpcMs = (performance.now() - started) / callCount
    const rssBefore = await mainMemory()
    for (let index = 0; index < 100; index++) {
      const object = await createItemManager()
      await object.$release()
    }
    const rssAfter = await mainMemory()
    return { callCount, averageRpcMs, objectsCreatedAndReleased: 100, mainRssDeltaBytes: rssAfter - rssBefore }
  })
  await test('async callback result', async () => equal(await execute(async value => value + 50), 300))
  await test('multiple and nested callbacks', async () => {
    equal(await multiple(value => value + 1, value => value + 2), 33)
    equal(await nested(async value => add(value, 22)), 42)
  })
  await test('callback exception propagation', async () => rejects(() => callbackError(() => { throw new Error('renderer callback boom') }), 'renderer callback boom'))
  await test('Main function returned to Renderer', async () => {
    const handler = await createHandler(); equal(await handler(10), 20)
  })
  await test('Class factory, this, getter and private state', async () => {
    const manager = await createItemManager()
    assert(await manager.add(1, 'Item A'))
    equal(await manager.get(1), 'Item A'); equal(await manager.count, 1)
    await rejects(() => (manager as any).items, 'denied')
    await setFirstObjectId(manager.$ref.id)
  })
  await test('direct remote constructor queues calls', async () => {
    const counter = new RemoteCounter(7)
    equal(await counter.increment(), 8); equal(await counter.value, 8)
  })
  await test('exported class constructor', async () => {
    const manager = new ItemManager(); await manager.add(2, 'B'); equal(await manager.count, 1)
  })
  await test('properties, inherited getter, setter and nested object', async () => {
    const user = await createUser()
    equal(await user.name, 'Tom'); equal(await user.inherited, 'yes')
    await user.$set('name', 'Jack'); equal(await user.name, 'Jack')
    equal(await user.label, 'user'); await user.$set('label', 'changed'); equal(await user.label, 'changed')
    equal(await user.address.city, 'Singapore'); await user.address.$set('city', 'Tokyo'); equal(await user.address.city, 'Tokyo')
    equal(await user.$has('name'), true); assert((await user.$keys()).includes('address'))
    await rejects(() => (user as any).token, 'denied')
  })
  await test('stable remote identity and explicit release', async () => {
    const one = await getShared(); const two = await getShared(); assert(one === two)
    const manager = await createItemManager(); const id = manager.$ref.id
    await manager.$release(); await rejects(() => manager.count, 'released')
    const recreated = await createItemManager(); assert(recreated.$ref.id !== id)
  })
  await test('event broadcast, target, except and unsubscribe', async () => {
    let step = 'subscribe'
    try {
    const values: number[] = []
    const one = subscribe('integration:event', data => { values.push(data.value) })
    const two = subscribe('integration:event', data => { values.push(data.value * 10) })
    const bad = subscribe('integration:event', () => { throw new Error('isolated listener') })
    await Promise.all([one.ready, two.ready, bad.ready])
    step = 'wait second'; await waitForSecond()
    step = 'broadcast'; await emitGlobal(1); await waitForSecondEvents(1)
    step = 'target'; await emitToFirst(2); await new Promise(resolve => setTimeout(resolve, 50))
    step = 'except'; await emitExceptFirst(3); await waitForSecondEvents(2)
    assert(values.includes(1) && values.includes(10) && values.includes(2) && values.includes(20))
    assert(!values.includes(3) && !values.includes(30))
    step = 'unsubscribe'; await one(); await two(); await bad()
    step = 'after unsubscribe'; await emitGlobal(4); await waitForSecondEvents(3)
    equal(values.length, 4)
    } catch (error) { throw new Error(`${step}: ${error instanceof Error ? error.message : String(error)}`) }
  })
  await test('development service reload value', async () => {
    const value = await hotValue()
    assert(value === 'one' || value === 'two')
    return { hotValue: value }
  })
  await test('secure Electron renderer defaults', async () => {
    const scope = window as any
    equal(scope.ipcRenderer, undefined); equal(scope.require, undefined)
    equal(typeof process, 'undefined')
  })
  await finishSecond()
}

async function secondWindow() {
  await test('second window can call services', async () => equal(await add(20, 22), 42))
  await test('multi-window subscription', async () => {
    const received: number[] = []
    const subscription = subscribe('integration:event', data => { received.push(data.value); void recordSecondEvent() })
    await subscription.ready
    await markSecondReady()
    await waitForFinish()
    equal(received.join(','), '1,3,4')
    await subscription()
  })
  await test('cross-window object reference is denied', async () => {
    const id = await getFirstObjectId()
    const bridge = (globalThis as any).__electronMainRPC__ as RPCBridge
    const response = await bridge.invoke({ id: 'forged-cross-window', type: 'object.get', objectId: id, property: 'count' })
    equal(response.success, false); equal(response.error?.code, 'OBJECT_ACCESS_DENIED')
  })
}

try {
  if (role === 'first') await firstWindow()
  else await secondWindow()
} catch (error) {
  tests.push({ name: 'unhandled suite error', pass: false, error: String(error) })
}
status.textContent = JSON.stringify(tests, null, 2)
;(window as any).__integrationTest.send({ role, tests })
