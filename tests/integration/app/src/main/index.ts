import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { setWindows } from './event-control.js'

const results: any[] = []
let finished = false

async function finish(code: number) {
  if (finished) return
  finished = true
  const report = { mode: process.env.INTEGRATION_MODE ?? 'production', results }
  const output = path.resolve(__dirname, '..', '..', '..', 'results')
  await fs.mkdir(output, { recursive: true })
  await fs.writeFile(path.join(output, `${report.mode}.json`), JSON.stringify(report, null, 2))
  console.log(`ELECTRON_RPC_INTEGRATION ${JSON.stringify(report)}`)
  if (process.env.INTEGRATION_HOLD === '1') return
  app.exit(code)
}

app.whenReady().then(() => {
  const preload = path.join(__dirname, '../preload/index.js')
  const html = path.join(__dirname, '../renderer/index.html')
  const preferences = { preload, contextIsolation: true, nodeIntegration: false, sandbox: true }
  const first = new BrowserWindow({ show: false, webPreferences: preferences })
  const second = new BrowserWindow({ show: false, webPreferences: preferences })
  setWindows(first.webContents.id, second.webContents.id)
  const developmentURL = process.env.ELECTRON_RENDERER_URL
  if (developmentURL) {
    void first.loadURL(`${developmentURL}/?role=first`)
    void second.loadURL(`${developmentURL}/?role=second`)
  } else {
    void first.loadFile(html, { query: { role: 'first' } })
    void second.loadFile(html, { query: { role: 'second' } })
  }
  setTimeout(() => void finish(2), 45_000)
}).catch(error => {
  results.push({ role: 'main-startup', tests: [{ name: String(error), pass: false }] })
  void finish(1)
})

ipcMain.on('integration:result', (_event, result) => {
  results.push(result)
  const failed = results.some(item => item.tests?.some((test: any) => !test.pass))
  if (results.length === 2) void finish(failed ? 1 : 0)
})

process.on('uncaughtException', error => {
  console.error(error)
  results.push({ role: 'main', tests: [{ name: error.message, pass: false }] })
  void finish(1)
})
