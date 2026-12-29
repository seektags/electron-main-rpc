import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const appDir = path.join(root, 'tests', 'integration', 'app')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const env = { ...process.env, INTEGRATION_MODE: 'development', INTEGRATION_HOLD: '1' }
const reportPath = path.join(root, 'tests', 'integration', 'results', 'development.json')
const hotPath = path.join(appDir, 'src', 'main', 'services', 'hot.ts')
const addedPath = path.join(appDir, 'src', 'main', 'services', 'added.ts')
const typesDirectory = path.join(appDir, 'node_modules', '@main', 'services')
const originalHot = await fs.readFile(hotPath, 'utf8')
if (!originalHot.includes("'one'")) throw new Error('Hot-update fixture must start with hotValue() returning one')
try {
  await fs.access(addedPath)
  throw new Error(`Refusing to overwrite existing fixture: ${addedPath}`)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const executable = process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : npm
const args = process.platform === 'win32' ? ['/d', '/s', '/c', npm, 'run', 'dev'] : ['run', 'dev']
const child = spawn(executable, args, {
  cwd: appDir,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32'
})
let output = ''
let exitError
child.stdout.on('data', chunk => { output = `${output}${chunk}`.slice(-40_000); process.stdout.write(chunk) })
child.stderr.on('data', chunk => { output = `${output}${chunk}`.slice(-40_000); process.stderr.write(chunk) })
child.once('error', error => { exitError = error })
child.once('exit', (code, signal) => {
  exitError ??= new Error(`electron-vite dev exited early with code=${String(code)} signal=${String(signal)}`)
})

let previousMtime = Date.now() - 1
let createdAdded = false
try {
  const initial = await waitForReport(previousMtime, 'one')
  previousMtime = initial.mtimeMs
  console.log('Development hot update 1/4: initial service graph passed.')

  await fs.writeFile(hotPath, "export function hotValue() { return 'two' }\n")
  const modified = await waitForReport(previousMtime, 'two')
  previousMtime = modified.mtimeMs
  console.log('Development hot update 2/4: modified service was reloaded.')

  await fs.writeFile(addedPath, "export function addedService() { return 'added' }\n")
  createdAdded = true
  const added = await waitForReport(previousMtime, 'two')
  previousMtime = added.mtimeMs
  await waitForTypes(true)
  console.log('Development hot update 3/4: added service was scanned and typed.')

  await fs.unlink(addedPath)
  createdAdded = false
  const deleted = await waitForReport(previousMtime, 'two')
  previousMtime = deleted.mtimeMs
  await waitForTypes(false)
  console.log('Development hot update 4/4: deleted service mapping and types were removed.')

  const tests = deleted.report.results.flatMap(item => item.tests)
  console.log(`Development integration passed: ${tests.filter(test => test.pass).length}/${tests.length}; create/update/delete hot updates passed.`)
} finally {
  await stop(child)
  await fs.writeFile(hotPath, originalHot)
  if (createdAdded) await fs.unlink(addedPath).catch(error => { if (error.code !== 'ENOENT') throw error })
}

async function waitForReport(afterMtime, expectedHotValue, timeout = 90_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (exitError) throw new Error(`${exitError.message}\n${output}`)
    try {
      const stat = await fs.stat(reportPath)
      if (stat.mtimeMs > afterMtime) {
        const report = JSON.parse(await fs.readFile(reportPath, 'utf8'))
        const tests = report.results?.flatMap(item => item.tests) ?? []
        if (report.results?.length === 2 && tests.length > 0) {
          const failures = tests.filter(test => !test.pass)
          if (failures.length) throw new Error(`Development report contains failed tests: ${JSON.stringify(failures)}`)
          const hotTest = tests.find(test => test.name === 'development service reload value')
          const hotValue = hotTest?.metrics?.hotValue
          if (hotValue === expectedHotValue) return { report, mtimeMs: stat.mtimeMs }
        }
      }
    } catch (error) {
      if (error.message?.startsWith('Development report contains failed tests')) throw error
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
    await delay(250)
  }
  throw new Error(`Timed out waiting for hotValue=${expectedHotValue}\n${output}`)
}

async function waitForTypes(expectAdded, timeout = 30_000) {
  const deadline = Date.now() + timeout
  const declarationPath = path.join(typesDirectory, 'added.d.ts')
  const mapPath = `${declarationPath}.map`
  while (Date.now() < deadline) {
    if (exitError) throw new Error(`${exitError.message}\n${output}`)
    const source = await fs.readFile(declarationPath, 'utf8').catch(() => '')
    const map = await fs.readFile(mapPath, 'utf8').catch(() => '')
    const present = source.includes('export function addedService') && map.includes('src/main/services/added.ts')
    if (present === expectAdded) return
    await delay(100)
  }
  throw new Error(`Timed out waiting for added service declaration and source map to be ${expectAdded ? 'present' : 'removed'}`)
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function stop(target) {
  if (!target.pid || target.exitCode !== null || target.signalCode !== null) return
  if (process.platform === 'win32') {
    await new Promise(resolve => {
      const killer = spawn('taskkill', ['/pid', String(target.pid), '/T', '/F'], { stdio: 'ignore' })
      killer.once('error', () => resolve())
      killer.once('exit', () => resolve())
    })
  } else {
    try { process.kill(-target.pid, 'SIGTERM') } catch { /* Process tree already exited. */ }
  }
  await Promise.race([
    new Promise(resolve => target.once('exit', resolve)),
    delay(10_000)
  ])
}
