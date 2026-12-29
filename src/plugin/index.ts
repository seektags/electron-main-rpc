import path from 'node:path'
import type { Plugin } from 'vite'
import type { ElectronRPCOptions, ResolvedElectronRPCOptions } from '../types/options.js'
import { resolveOptions, resolveServicesDirectory } from './config.js'
import { detectTarget, detectUnresolvedTarget, type RPCTarget } from './detect-target.js'
import { entryPaths, generateMain, generatePreload, generateRenderer, injectEntry, MAIN_VIRTUAL, PRELOAD_VIRTUAL, RESOLVED_MAIN_VIRTUAL, RESOLVED_PRELOAD_VIRTUAL, RESOLVED_SERVICE_PREFIX } from './generator.js'
import type { ServiceScanResult } from './scanner.js'

export function electronRPC(userOptions: ElectronRPCOptions): Plugin {
  const options = resolveOptions(userOptions)
  const projectRoot = process.cwd()
  const servicesDirectory = resolveServicesDirectory(projectRoot, options)
  let target: RPCTarget | undefined
  let scan: ServiceScanResult = { services: [], classes: new Map() }
  let entries: string[] = []
  let refreshVersion = 0

  const refresh = async () => {
    const version = ++refreshVersion
    const [{ scanServices }, types] = await Promise.all([
      import('./scanner.js'),
      options.types ? import('./type-generator.js') : Promise.resolve(undefined)
    ])
    const next = await scanServices(servicesDirectory, options)
    if (version !== refreshVersion) return
    scan = next
    if (types) await types.generateTypeDeclarations(projectRoot, options.importPrefix, scan)
    if (options.debug) console.log(`[electron-main-rpc] ${target ?? 'unknown'}: ${scan.services.length} services, ${scan.services.reduce((sum, service) => sum + service.exports.length, 0)} exports`)
  }

  const isServiceFile = (file: string) => {
    const relative = path.relative(servicesDirectory, path.resolve(file))
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
  }

  return {
    name: 'electron-main-rpc',
    enforce: 'pre',

    config(config) {
      if (detectUnresolvedTarget(config) !== 'preload') return
      // Sandboxed preload cannot require an external runtime package. Bundle this
      // package (and broad dependency-regex matches) while retaining explicit externals.
      const build = config.build ??= {}
      ;(build as typeof build & { externalizeDeps?: boolean }).externalizeDeps = false
      const rollup = build.rollupOptions ??= {}
      if (Array.isArray(rollup.external)) {
        rollup.external = rollup.external.filter(item => {
          if (typeof item === 'string') return item !== 'electron-main-rpc'
          if (item instanceof RegExp) return !item.source.includes('electron-main-rpc')
          return true
        })
      }
    },

    async configResolved(config) {
      target = detectTarget(config)
      entries = entryPaths(config).map(file => path.resolve(file))
      if ((target === 'main' || target === 'preload') && entries.length === 0) {
        throw new Error(`[electron-main-rpc] No recognizable ${target} entry was found. Configure build.lib.entry or build.rollupOptions.input.`)
      }
      await refresh()
    },

    async buildStart() {
      this.addWatchFile(servicesDirectory)
      for (const service of scan.services) this.addWatchFile(service.absolutePath)
    },

    resolveId(source) {
      if (source === MAIN_VIRTUAL) return RESOLVED_MAIN_VIRTUAL
      if (source === PRELOAD_VIRTUAL) return RESOLVED_PRELOAD_VIRTUAL
      if (target !== 'renderer') return null
      if (source === options.importPrefix) return `${RESOLVED_SERVICE_PREFIX}`
      if (source.startsWith(`${options.importPrefix}/`)) {
        const name = source.slice(options.importPrefix.length + 1).replace(/\\/g, '/').replace(/\/index$/, '')
        if (!name || name.split('/').includes('..')) throw new Error(`[electron-main-rpc] Invalid service import: ${source}`)
        return `${RESOLVED_SERVICE_PREFIX}${name}`
      }
      return null
    },

    load(id) {
      if (id === RESOLVED_MAIN_VIRTUAL) return generateMain(scan, options)
      if (id === RESOLVED_PRELOAD_VIRTUAL) return generatePreload(options)
      if (id.startsWith(RESOLVED_SERVICE_PREFIX)) return generateRenderer(id.slice(RESOLVED_SERVICE_PREFIX.length), scan)
      return null
    },

    transform(code, id) {
      if (target !== 'main' && target !== 'preload') return null
      const file = path.resolve(id.replace(/\?.*$/, ''))
      if (!entries.includes(file)) return null
      return { code: injectEntry(code, target === 'main' ? MAIN_VIRTUAL : PRELOAD_VIRTUAL), map: null }
    },

    async watchChange(id, change) {
      if (!isServiceFile(id) || !['create', 'update', 'delete'].includes(change.event)) return
      await refresh()
    },

    configureServer(server) {
      if (target !== 'renderer') return
      server.watcher.add(servicesDirectory)
      const update = async (file: string) => {
        if (!isServiceFile(file)) return
        await refresh()
        for (const [id, module] of server.moduleGraph.idToModuleMap) {
          if (id.startsWith(RESOLVED_SERVICE_PREFIX)) server.moduleGraph.invalidateModule(module)
        }
        server.ws.send({ type: 'full-reload' })
      }
      server.watcher.on('add', update)
      server.watcher.on('change', update)
      server.watcher.on('unlink', update)
    }
  }
}

export type { ServiceMetadata, ServiceScanResult, ServiceExport, ScannedClass } from './scanner.js'
