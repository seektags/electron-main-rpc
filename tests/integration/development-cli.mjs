import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'app')
process.chdir(appDir)
const originalSpawn = childProcess.spawn
childProcess.spawn = function (command, args, options) {
  if (String(command).toLowerCase().endsWith('electron.exe') || String(command).endsWith('/electron')) {
    options = { ...options, env: { ...(options?.env ?? process.env) } }
    delete options.env.ELECTRON_RUN_AS_NODE
  }
  return originalSpawn.call(this, command, args, options)
}
syncBuiltinESMExports()

const { createServer } = await import('electron-vite')
await createServer({ root: appDir, build: { watch: true } }, { rendererOnly: false })
