import { describe, expect, it, vi } from 'vitest'
import type { ServiceDefinitions } from '../src/runtime/main-dispatcher.js'
import { BRIDGE_KEY } from '../src/runtime/protocol.js'
import { MemoryRPCNetwork } from './helpers/memory-rpc.js'

const services: ServiceDefinitions = {
  test: {
    module: {
      execute: async (callback: (value: number) => Promise<number> | number) => (await callback(100)) * 2
    },
    exports: { execute: 'function' }
  }
}

type RendererModule = typeof import('../src/runtime/renderer-client.js')

describe('independently bundled renderer entries', () => {
  it('shares one default client between service calls and event subscriptions', async () => {
    const network = new MemoryRPCNetwork()
    network.createMain({ services })
    const bridge = network.createBridge(1)
    const scope = globalThis as Record<string, unknown>
    const previousBridge = scope[BRIDGE_KEY]
    scope[BRIDGE_KEY] = bridge
    let eventEntry: RendererModule | undefined
    let serviceEntry: RendererModule | undefined

    try {
      eventEntry = await import('../src/runtime/renderer-client.js')
      vi.resetModules()
      serviceEntry = await import('../src/runtime/renderer-client.js')

      const unsubscribe = eventEntry.subscribe('ready', () => {})
      await unsubscribe.ready
      const execute = serviceEntry.createServiceFunction<(
        callback: (value: number) => Promise<number>
      ) => Promise<number>>('test', 'execute')

      await expect(execute(async value => value + 50)).resolves.toBe(300)
      await unsubscribe()
    } finally {
      eventEntry?.setRendererClient(undefined)
      serviceEntry?.setRendererClient(undefined)
      if (previousBridge === undefined) delete scope[BRIDGE_KEY]
      else scope[BRIDGE_KEY] = previousBridge
      vi.resetModules()
    }
  })
})
