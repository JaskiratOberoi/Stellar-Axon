import { BrowserWindow, Menu, Tray, app, dialog, ipcMain, nativeImage, shell } from 'electron'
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

// ---- Running in the background ------------------------------------------------
//
// Axon is a service the analyser and the interfacing software depend on, so it
// keeps running when its window is closed: the window hides to the tray, and
// only the tray's Quit (or Windows shutting down) stops it. At login it starts
// hidden (--hidden), straight to the tray.

let tray: Tray | null = null
let quitting = false
let trayHintShown = false
/** Something changed while the window was hidden; refresh it once when it is shown. */
let staleWhileHidden = false

const startedHidden = (): boolean => process.argv.includes('--hidden')

function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(here, '../../build/icon.png')
}

function showWindow(): void {
  if (!win || win.isDestroyed()) {
    createWindow(true)
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Tell the window the data changed, or remember to when it is next shown. */
function notifyChanged(): void {
  if (!win || win.isDestroyed()) return
  if (win.isVisible() && !win.isMinimized()) win.webContents.send('axon:changed')
  else staleWhileHidden = true
}

function flushStale(): void {
  if (!staleWhileHidden || !win || win.isDestroyed()) return
  staleWhileHidden = false
  win.webContents.send('axon:changed')
}

function updateTrayTip(): void {
  if (!tray || !engine) return
  const on = engine.getStatus().analysers.filter((a) => a.enabled)
  const listening = on.filter((a) => a.listening)
  const text = on.length === 0 ? 'no analyser switched on'
    : listening.length === on.length ? (on.length === 1 ? `receiving on port ${on[0].port}` : `receiving from ${on.length} analysers`)
      : `${on.length - listening.length} of ${on.length} analysers not receiving: open Axon`
  // Windows cuts tray tooltips at 127 characters.
  tray.setToolTip(`Stellar Axon: ${text}`.slice(0, 127))
}

function createTray(): void {
  if (tray) return
  const img = nativeImage.createFromPath(iconPath())
  tray = new Tray(img.isEmpty() ? img : img.resize({ width: 16, height: 16 }))
  tray.setToolTip('Stellar Axon')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Stellar Axon', click: () => showWindow() },
    { type: 'separator' },
    { label: 'Quit Stellar Axon', click: () => app.quit() }
  ]))
  tray.on('click', () => showWindow())
  tray.on('double-click', () => showWindow())
}

/** Start with Windows, hidden in the tray. Only for the installed app: from source it would register electron.exe. */
function registerLoginItem(): void {
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: ['--hidden'] })
}

function createWindow(show: boolean): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    backgroundColor: '#0c0d0f',
    title: 'Stellar Axon',
    icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  const w = win
  w.once('ready-to-show', () => {
    if (show) w.show()
  })
  // The app never navigates away from its own page; outside links open in the browser.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e) => e.preventDefault())

  // A renderer that crashes or runs out of memory reloads itself, so the window never
  // stays blank while results keep flowing; a page that fails every time stops after five.
  let reloads = 0
  let lastCrash = 0
  const recover = (): void => {
    if (quitting || w.isDestroyed()) return
    const now = Date.now()
    if (now - lastCrash > 60_000) reloads = 0
    lastCrash = now
    if (++reloads > 5) return
    w.webContents.reload()
  }
  w.webContents.on('render-process-gone', recover)
  w.webContents.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    if (code !== -3 && isMainFrame) recover()
  })

  w.on('show', flushStale)
  w.on('restore', flushStale)

  // Closing hides to the tray: receiving and forwarding carry on.
  w.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    w.hide()
    if (!trayHintShown && tray) {
      trayHintShown = true
      tray.displayBalloon({
        iconType: 'info',
        title: 'Stellar Axon is still running',
        content: 'Results keep arriving and forwarding. To stop Axon, right-click its tray icon and choose Quit.'
      })
    }
  })
  // Windows is logging off or shutting down: close the database cleanly while there is time.
  w.on('session-end', () => {
    quitting = true
    void engine?.stop()
  })
  w.on('closed', () => {
    if (win === w) win = null
  })

  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void w.loadFile(join(here, '../renderer/index.html'))
}

// Keep the data folder at %APPDATA%\stellar-axon whether run from source or installed: the
// installer names the app "Stellar Axon", which would otherwise move it and leave the results behind.
// The single-instance lock lives in this folder too, so a copy run from source and the
// installed app can never both be open, and never both listen on the analyser port.
app.setPath('userData', join(app.getPath('appData'), 'stellar-axon'))
app.setAppUserModelId('com.stellarinfomatica.axon')

if (!app.requestSingleInstanceLock()) {
  // Axon is already running: it shows its window (second-instance below) and this copy leaves.
  app.quit()
} else {
  app.on('second-instance', () => showWindow())

  void app.whenReady().then(async () => {
    engine = new Engine(app.getPath('userData'), __APP_VERSION__)
    engine.on('changed', () => {
      notifyChanged()
      updateTrayTip()
    })

    ipcMain.handle('axon', async (_event, method: string, args: unknown[]) => {
      if (method === 'exportReport') return await exportReport(Array.isArray(args) ? args[0] : undefined)
      if (!engine || !METHODS.has(method)) throw new Error(`Unknown request: ${method}`)
      const fn = (engine as unknown as Record<string, (...a: unknown[]) => unknown>)[method]
      return await fn.apply(engine, Array.isArray(args) ? args : [])
    })

    createTray()
    registerLoginItem()
    await engine.start()
    updateTrayTip()
    createWindow(!startedHidden())
    app.on('activate', () => showWindow())
  })

  // The window only hides, so this fires only on a real quit; nothing to do but let it happen.
  app.on('window-all-closed', () => {
    if (quitting) app.quit()
  })

  // Every way out (tray Quit, an installer closing Axon, Windows shutting down) comes
  // through here: stop the services and close the database once, then exit.
  let stopped = false
  app.on('before-quit', (e) => {
    quitting = true
    if (stopped || !engine) return
    e.preventDefault()
    void engine.stop().finally(() => {
      stopped = true
      tray?.destroy()
      tray = null
      app.quit()
    })
  })
}
