import path from 'node:path'
import type { ResolvedConfig, UserConfig } from 'vite'

export type RPCTarget = 'main' | 'preload' | 'renderer'

export function detectTarget(config: ResolvedConfig): RPCTarget {
  const out = config.build.outDir ? path.basename(path.resolve(config.build.outDir)).toLowerCase() : ''
  if (out === 'main' || out === 'preload') return out
  if (config.build.ssr) {
    const root = path.basename(path.resolve(config.root)).toLowerCase()
    if (root === 'preload') return 'preload'
    if (root === 'main') return 'main'
    throw new Error('[electron-main-rpc] Cannot identify Main/Preload target. Set build.outDir to a directory ending in main or preload.')
  }
  return 'renderer'
}

export function detectUnresolvedTarget(config: UserConfig): RPCTarget | undefined {
  const out = config.build?.outDir ? path.basename(path.resolve(config.build.outDir)).toLowerCase() : ''
  if (out === 'main' || out === 'preload') return out
  const root = config.root ? path.basename(path.resolve(config.root)).toLowerCase() : ''
  if (root === 'main' || root === 'preload') return root
  if (config.build?.ssr === false) return 'renderer'
  return undefined
}
