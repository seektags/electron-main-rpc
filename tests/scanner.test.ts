import { promises as fs } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveOptions } from '../src/plugin/config.js'
import { scanServices, serviceName } from '../src/plugin/scanner.js'

async function fixture(files: Record<string, string>) {
  const directory = path.join(process.cwd(), 'tests', '.tmp', `scan-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(directory, name)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content)
  }
  return directory
}

const options = resolveOptions({ services: 'unused' })

describe('service scanner', () => {
  it('recursively discovers named functions, arrow functions and classes', async () => {
    const directory = await fixture({
      'database.ts': 'export function query(sql: string) { return sql }\nexport const version = () => "1"\nconst hidden = () => 0',
      'system/app.ts': 'export class App { private token = "x"; name = "app"; get version() { return "1" }; run() {} }',
      'ignored.test.ts': 'export function nope() {}'
    })
    const result = await scanServices(directory, options)
    expect(result.services.map(item => item.name)).toEqual(['database', 'system/app'])
    expect(result.services[0]?.exports).toEqual([{ name: 'query', kind: 'function' }, { name: 'version', kind: 'function' }])
    expect(result.services.some(item => item.name === 'ignored.test')).toBe(false)
    expect(result.classes.get('App')?.private.has('token')).toBe(true)
    expect(result.classes.get('App')?.properties.has('version')).toBe(true)
  })

  it('reports missing directories and syntax errors', async () => {
    await expect(scanServices(path.join(process.cwd(), 'tests', '.tmp', 'does-not-exist'), options)).rejects.toThrow('does not exist')
    const directory = await fixture({ 'bad.ts': 'export function {' })
    await expect(scanServices(directory, options)).rejects.toThrow('Syntax error')
  })

  it('rejects duplicate class policies and default exports', async () => {
    const duplicates = await fixture({ 'a.ts': 'class Same {}; export function a() { return new Same() }', 'b.ts': 'class Same {}; export function b() { return new Same() }' })
    await expect(scanServices(duplicates, options)).rejects.toThrow('Duplicate class')
    const defaults = await fixture({ 'a.ts': 'export default function nope() {}' })
    await expect(scanServices(defaults, options)).rejects.toThrow('Default exports')
  })

  it('normalizes stable service paths', () => {
    expect(serviceName('system/index.ts')).toBe('system')
    expect(serviceName('system/app.mts')).toBe('system/app')
  })
})
