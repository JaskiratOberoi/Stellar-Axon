import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Engine } from './core/engine'
import { reportFileName, reportFooter, reportHtml } from './core/report'

declare const __APP_VERSION__: string

const here = dirname(fileURLToPath(import.meta.url))
let engine: Engine | null = null
let win: BrowserWindow | null = null

/** Methods the renderer may call. Anything else is rejected. */
const METHODS = new Set([
  'listSamples', 'getSample', 'editResult', 'markReviewed', 'release', 'resend',
  'getSettings', 'saveSettings', 'getStatus', 'getLog', 'getAddresses', 'simulate', 'seedShowcase'
])

/**
 * Print one sample's report to a PDF the reviewer chooses a place for.
 * Returns the saved path, or null if they cancelled.
 */
async function exportReport(id: unknown): Promise<string | null> {
  const sample = typeof id === 'number' ? engine?.getSample(id) : null
  if (!sample) throw new Error('That sample is no longer in Axon.')

  const options = {
    title: 'Save report',
    defaultPath: join(app.getPath('documents'), reportFileName(sample)),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  }
  const choice = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (choice.canceled || !choice.filePath) return null

  // The page is laid out by a hidden window that runs no scripts and loads
  // nothing but the report itself, from a private folder removed afterwards.
  const dir = await mkdtemp(join(app.getPath('temp'), 'axon-report-'))
  const page = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    const file = join(dir, 'report.html')
    await writeFile(file, reportHtml(sample, { generatedAt: new Date().toISOString(), version: __APP_VERSION__ }), 'utf-8')
    await page.loadFile(file)
    const pdf = await page.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.55, bottom: 0.7, left: 0.55, right: 0.55 },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: reportFooter(sample)
    })
    await writeFile(choice.filePath, pdf)
    return choice.filePath
  } finally {
    page.destroy()
    await rm(dir, { recursive: true, force: true })
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0c0d0f',
    title: 'Stellar Axon',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  // The app never navigates away from its own page; outside links open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(here, '../renderer/index.html'))
  win.on('closed', () => (win = null))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  void app.whenReady().then(async () => {
    engine = new Engine(app.getPath('userData'), __APP_VERSION__)
    engine.on('changed', () => win?.webContents.send('axon:changed'))

    ipcMain.handle('axon', async (_event, method: string, args: unknown[]) => {
      if (method === 'exportReport') return await exportReport(Array.isArray(args) ? args[0] : undefined)
      if (!engine || !METHODS.has(method)) throw new Error(`Unknown request: ${method}`)
      const fn = (engine as unknown as Record<string, (...a: unknown[]) => unknown>)[method]
      return await fn.apply(engine, Array.isArray(args) ? args : [])
    })

    await engine.start()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  // Keep receiving and forwarding results is the whole point, so closing the
  // window ends the app deliberately rather than hiding it; say so in the UI.
  app.on('window-all-closed', () => app.quit())

  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting || !engine) return
    e.preventDefault()
    quitting = true
    void engine.stop().finally(() => app.quit())
  })
}
