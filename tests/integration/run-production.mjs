import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const electronPath = createRequire(import.meta.url)('electron')

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const appDir = path.join(root, 'tests', 'integration', 'app')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

function run(command, args, cwd, env = process.env) {
  return new Promise((resolve, reject) => {
    const executable = process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : command
    const commandArgs = process.platform === 'win32' ? ['/d', '/s', '/c', command, ...args] : args
    const child = spawn(executable, commandArgs, { cwd, env, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)))
  })
}

async function filesUnder(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await filesUnder(file))
    else files.push(file)
  }
  return files
}

await run(npm, ['run', 'integration:build'], root)
const reportPath = path.join(root, 'tests', 'integration', 'results', 'production.json')
const started = Date.now()
const env = { ...process.env, INTEGRATION_MODE: 'production' }
delete env.ELECTRON_RUN_AS_NODE
const output = await new Promise((resolve, reject) => {
  const child = spawn(electronPath, ['.', '--disable-gpu'], { cwd: appDir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let text = ''
  const timer = setTimeout(() => { child.kill(); reject(new Error('Production Electron integration timed out')) }, 60_000)
  child.stdout.on('data', chunk => { text += chunk; process.stdout.write(chunk) })
  child.stderr.on('data', chunk => { text += chunk; process.stderr.write(chunk) })
  child.once('error', reject)
  child.once('exit', code => { clearTimeout(timer); resolve({ code, text }) })
})
if (output.code !== 0) throw new Error(`Electron production tests failed with exit code ${output.code}`)
const stat = await fs.stat(reportPath)
if (stat.mtimeMs < started) throw new Error('Electron did not produce a fresh production report')
const report = JSON.parse(await fs.readFile(reportPath, 'utf8'))
const tests = report.results.flatMap(item => item.tests)
if (!tests.length || tests.some(test => !test.pass)) throw new Error('Production report contains failed tests')

const rendererFiles = (await filesUnder(path.join(appDir, 'out', 'renderer'))).filter(file => file.endsWith('.js'))
for (const file of rendererFiles) {
  const content = await fs.readFile(file, 'utf8')
  if (content.includes('MAIN_IMPLEMENTATION_SECRET_9f381a')) throw new Error(`Main implementation leaked into ${file}`)
}
await fs.access(path.join(appDir, 'out', 'main', 'index.js'))
await fs.access(path.join(appDir, 'out', 'preload', 'index.js'))
console.log(`Production integration passed: ${tests.filter(test => test.pass).length}/${tests.length}; Main source is absent from Renderer bundles.`)
