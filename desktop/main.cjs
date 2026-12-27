// The desktop window. It starts the conversion engine, shows the screens and opens the system's save windows.
const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron')
const { spawn } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const token = crypto.randomBytes(32).toString('hex')
const root = path.join(__dirname, '..')
let engine
let origin
let win
let closing = false

function engineCommand() {
  const exe = process.platform === 'win32' ? 'fyltrix-engine.exe' : 'fyltrix-engine'
  if (app.isPackaged) return { file: path.join(process.resourcesPath, 'engine', exe), args: ['--with-parent'], cwd: undefined, ui: path.join(process.resourcesPath, 'ui') }
  const python = path.join(root, 'backend', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  return { file: python, args: ['-m', 'app', '--with-parent'], cwd: path.join(root, 'backend'), ui: path.join(root, 'frontend', 'dist') }
}

function startEngine() {
  return new Promise((resolve, reject) => {
    const { file, args, cwd, ui } = engineCommand()
    const logs = app.getPath('logs')
    fs.mkdirSync(logs, { recursive: true })
    const log = fs.createWriteStream(path.join(logs, 'engine.log')) // a fresh log at each start
    engine = spawn(file, args, {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, FYLTRIX_TOKEN: token, FYLTRIX_PORT: '0', FYLTRIX_UI_DIR: ui, PYTHONUTF8: '1' },
    })
    const timer = setTimeout(() => reject(new Error('The converter took too long to start.')), 60000)
    let text = ''
    engine.stdout.on('data', (d) => {
      text += d
      const m = /FYLTRIX_PORT=(\d+)/.exec(text)
      if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`) }
    })
    engine.stderr.pipe(log)
    engine.on('error', reject)
    engine.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`The converter stopped (code ${code}).`))
      if (origin && !closing) {
        dialog.showErrorBox('Fyltrix needs to restart', 'The converter stopped unexpectedly. Fyltrix will open again. Files you had added must be added again.')
        app.relaunch()
        app.exit(1)
      }
    })
  })
}

async function api(route, json) {
  const r = await fetch(origin + route, json ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fyltrix-Token': token }, body: JSON.stringify(json) } : { headers: { 'X-Fyltrix-Token': token } })
  const body = await r.json()
  if (!r.ok) throw new Error(body.message)
  return body
}

// Waits until the engine, which prints its port just before it starts listening, answers.
async function engineReady() {
  for (let n = 0; ; n++) {
    try { return await api('/api/status') } catch (e) {
      if (n > 150) throw e
      await new Promise((r) => setTimeout(r, 200))
    }
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 880, minWidth: 720, minHeight: 560, title: 'Fyltrix', backgroundColor: '#f1f2f4', autoHideMenuBar: true, show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  })
  win.once('ready-to-show', () => win.show())
  // Only the official passport pages open, and always in the person's own browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) e.preventDefault() })
  // If the window's own process dies (for example when the computer runs out of memory), show it again.
  let crashes = 0
  win.webContents.on('render-process-gone', (_e, details) => {
    fs.appendFileSync(path.join(app.getPath('logs'), 'window.log'), `${new Date().toISOString()} ${details.reason} ${details.exitCode}\n`)
    if (closing || details.reason === 'clean-exit' || ++crashes > 3) return
    win.loadURL(origin)
    dialog.showMessageBox(win, { type: 'warning', message: 'The window had to reload', detail: 'Your computer may be low on memory. Close some other programs, then add your files again.' })
  })
  win.loadURL(origin)
}

const ids = (v) => { if (!Array.isArray(v) || !v.length || v.some((i) => !/^[0-9a-f]{32}$/.test(i))) throw new Error('Unknown result.'); return v }
const safeName = (n) => path.basename(String(n)) || 'file'
const lastFolder = () => folder ?? app.getPath('downloads')
let folder

function handle(name, work) {
  ipcMain.handle(name, async (event, ...args) => {
    if (new URL(event.senderFrame.url).origin !== origin) return { error: 'Not allowed.' }
    try { return await work(...args) } catch (e) { return { error: e.message } }
  })
}
async function saveTo(jobs, name) {
  const file = safeName(name)
  const ext = path.extname(file).slice(1)
  const pick = await dialog.showSaveDialog(win, { defaultPath: path.join(lastFolder(), file), filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [] })
  if (pick.canceled) return null
  folder = path.dirname(pick.filePath)
  return api('/api/save', { jobs, path: pick.filePath })
}
handle('save-file', (job, name) => saveTo(ids([job]), name))
handle('save-zip', (jobs, name) => saveTo(ids(jobs), name))
handle('save-all', async (jobs) => {
  const pick = await dialog.showOpenDialog(win, { title: 'Choose where to save the files', buttonLabel: 'Save here', defaultPath: lastFolder(), properties: ['openDirectory', 'createDirectory'] })
  if (pick.canceled) return null
  folder = pick.filePaths[0]
  return api('/api/save', { jobs: ids(jobs), folder })
})
handle('show', (target) => {
  // Opens the folder; never runs the file.
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) shell.openPath(target)
  else shell.showItemInFolder(path.normalize(String(target)))
})

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(async () => {
    try {
      const url = await startEngine()
      origin = url
      await engineReady()
      // The token is added here, so the page itself never sees it.
      session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, (d, done) => done({ requestHeaders: { ...d.requestHeaders, 'X-Fyltrix-Token': token } }))
      session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false))
      createWindow()
      app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow() })
    } catch (e) {
      closing = true
      dialog.showErrorBox('Fyltrix couldn’t start', `${e.message}\n\nDetails are in ${path.join(app.getPath('logs'), 'engine.log')}`)
      app.exit(1)
    }
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('will-quit', (e) => {
    if (!engine || engine.exitCode !== null || closing) return
    // Closing its input asks the engine to delete its working files and stop.
    e.preventDefault()
    closing = true
    const force = setTimeout(() => engine.kill(), 12000)
    engine.on('exit', () => { clearTimeout(force); app.exit(0) })
    engine.stdin.end()
  })
}
