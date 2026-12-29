import path from 'node:path'
import type { ElectronRPCOptions, ResolvedElectronRPCOptions } from '../types/options.js'

export function resolveOptions(options: ElectronRPCOptions): ResolvedElectronRPCOptions {
  if (!options || typeof options.services !== 'string' || !options.services.trim()) {
    throw new TypeError('electronRPC requires a non-empty services directory')
  }
  const resolved: ResolvedElectronRPCOptions = {
    services: options.services,
    importPrefix: trimSlashes(options.importPrefix ?? '@main/services'),
    channelPrefix: options.channelPrefix ?? 'electron-main-rpc',
    types: options.types ?? true,
    include: options.include ?? ['**/*.{ts,js,mts,mjs}'],
    exclude: options.exclude ?? ['**/*.test.*', '**/*.spec.*'],
    debug: options.debug ?? false,
    timeout: options.timeout ?? 30_000
  }
  if (!resolved.importPrefix) throw new TypeError('importPrefix cannot be empty')
  if (!resolved.channelPrefix || /[\s:]/.test(resolved.channelPrefix)) throw new TypeError('channelPrefix must be non-empty and contain no whitespace or colon')
  if (!Number.isFinite(resolved.timeout) || resolved.timeout <= 0) throw new TypeError('timeout must be a positive number')
  return resolved
}

export function resolveServicesDirectory(projectRoot: string, options: ResolvedElectronRPCOptions): string {
  return path.resolve(projectRoot, options.services)
}

function trimSlashes(value: string): string {
  return value.trim().replace(/\/+$/, '')
}
