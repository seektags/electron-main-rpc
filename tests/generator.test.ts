import { describe, expect, it } from 'vitest'
import { resolveOptions } from '../src/plugin/config.js'
import { generateMain, generatePreload, generateRenderer, injectEntry } from '../src/plugin/generator.js'
import type { ServiceScanResult } from '../src/plugin/scanner.js'

const options = resolveOptions({ services: 'src/main/services' })
const scan: ServiceScanResult = {
  services: [{ name: 'item', absolutePath: 'F:/app/src/main/services/item.ts', exports: [{ name: 'getItem', kind: 'function' }, { name: 'ItemManager', kind: 'class' }] }],
  classes: new Map([['ItemManager', { name: 'ItemManager', properties: new Set(['add']), private: new Set(['items']) }]])
}

describe('code generator', () => {
  it('generates a fixed-channel Main whitelist without dynamic loading', () => {
    const code = generateMain(scan, options)
    expect(code).toContain('bootstrapMainRPC')
    expect(code).toContain('"getItem": "function"')
    expect(code).toContain('"ItemManager": "class"')
    expect(code).toContain('new Set(["items"])')
    expect(code).not.toContain('import(request')
  })

  it('generates minimal Preload and generated Renderer exports', () => {
    expect(generatePreload(options)).toContain('installPreloadBridge')
    const renderer = generateRenderer('item', scan)
    expect(renderer).toContain('createServiceFunction("item", "getItem")')
    expect(renderer).toContain('createConstructorProxy("item", "ItemManager")')
    expect(renderer).not.toContain('F:/app')
  })

  it('injects entry initialization without source changes', () => {
    expect(injectEntry('console.log("main")', 'virtual:test')).toBe('import "virtual:test";\nconsole.log("main")')
  })
})
