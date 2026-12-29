import path from 'node:path'
import type { ResolvedElectronRPCOptions } from '../types/options.js'
import type { ServiceScanResult } from './scanner.js'

export const MAIN_VIRTUAL = 'virtual:electron-main-rpc/main'
export const PRELOAD_VIRTUAL = 'virtual:electron-main-rpc/preload'
export const RESOLVED_MAIN_VIRTUAL = '\0electron-main-rpc:main'
export const RESOLVED_PRELOAD_VIRTUAL = '\0electron-main-rpc:preload'
export const RESOLVED_SERVICE_PREFIX = '\0electron-main-rpc:service:'

export function generateMain(scan: ServiceScanResult, options: ResolvedElectronRPCOptions): string {
  const imports = scan.services.map((service, index) => `import * as __rpc_service_${index} from ${JSON.stringify(normalize(service.absolutePath))};`).join('\n')
  const services = scan.services.map((service, index) => {
    const module = service.exports.map(item => `${JSON.stringify(item.name)}: __rpc_service_${index}.${item.name}`).join(', ')
    const exports = service.exports.map(item => `${JSON.stringify(item.name)}: ${JSON.stringify(item.kind)}`).join(', ')
    return `${JSON.stringify(service.name)}: { module: { ${module} }, exports: { ${exports} } }`
  }).join(',\n')
  const policies = [...scan.classes.values()].map(item => `[${JSON.stringify(item.name)}, { properties: new Set(${JSON.stringify([...item.properties])}), private: new Set(${JSON.stringify([...item.private])}) }]`).join(',\n')
  return `${imports}\nimport { bootstrapMainRPC } from 'electron-main-rpc/runtime/main';\nbootstrapMainRPC({\n  channelPrefix: ${JSON.stringify(options.channelPrefix)},\n  timeout: ${JSON.stringify(options.timeout)},\n  debug: ${JSON.stringify(options.debug)},\n  services: {\n${services}\n  },\n  classPolicies: new Map([\n${policies}\n  ])\n});\n`
}

export function generatePreload(options: ResolvedElectronRPCOptions): string {
  return `import { installPreloadBridge } from 'electron-main-rpc/runtime/preload';\ninstallPreloadBridge(${JSON.stringify(options.channelPrefix)});\n`
}

export function generateRenderer(serviceName: string, scan: ServiceScanResult): string {
  const service = scan.services.find(item => item.name === serviceName)
  if (!service) throw new Error(`[electron-main-rpc] Unknown service module: ${serviceName}`)
  const functions = service.exports.filter(item => item.kind === 'function')
  const classes = service.exports.filter(item => item.kind === 'class')
  const lines = [
    `import { createServiceFunction${classes.length ? ', createConstructorProxy' : ''} } from 'electron-main-rpc/runtime/renderer';`
  ]
  for (const item of functions) lines.push(`export const ${item.name} = createServiceFunction(${JSON.stringify(serviceName)}, ${JSON.stringify(item.name)});`)
  for (const item of classes) lines.push(`export const ${item.name} = createConstructorProxy(${JSON.stringify(serviceName)}, ${JSON.stringify(item.name)});`)
  return `${lines.join('\n')}\n`
}

export function injectEntry(code: string, virtualModule: string): string {
  return `import ${JSON.stringify(virtualModule)};\n${code}`
}

export function entryPaths(config: { build: { lib?: false | { entry?: unknown }; rollupOptions?: { input?: unknown } } }): string[] {
  const entry = (config.build.lib || undefined)?.entry ?? config.build.rollupOptions?.input
  if (typeof entry === 'string') return [path.resolve(entry)]
  if (Array.isArray(entry)) return entry.filter((item): item is string => typeof item === 'string').map(item => path.resolve(item))
  if (entry && typeof entry === 'object') return Object.values(entry).filter((item): item is string => typeof item === 'string').map(item => path.resolve(item))
  return []
}

function normalize(value: string): string {
  return value.split(path.sep).join('/')
}
