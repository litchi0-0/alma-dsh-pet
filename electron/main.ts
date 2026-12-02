// Electron 主进程：透明置顶窗、鼠标穿透、托盘、原生菜单、系统通知、位置持久化、开机自启、alma watcher。
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, screen, shell, Tray } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CliAlmaBridge } from './almaBridge'
import { ConfigStore } from './config'
import { positionForCorner, isVisibleIn, windowSizeFor } from '../shared/defaults'
import { allClipNames, parseManifest } from '../shared/manifest'
import type { AlmaEvent, Manifest, Rect } from '../shared/types'
import { Watcher } from '../src/alma/watcher'

// dist-electron/electron/main.js → 项目根（开发时）/ app 根（打包后）
const APP_ROOT = join(__dirname, '..', '..')
const DEV_URL = process.env.VITE_DEV_SERVER_URL

function log(msg: string): void {
  console.log(`[alma-dsh-pet] ${msg}`)
}

let win: BrowserWindow | null = null
let tray: Tray | null = null
let config: ConfigStore
let manifest: Manifest
let watcher: Watcher
let isQuitting = false
let ignoringMouse = true

function trayIconPath(): string {
  return join(APP_ROOT, 'assets', 'tray.png')
}

function threadLink(id: string): string {
  const tpl = config.get().deepLinks.thread
  return tpl.includes('{id}') ? tpl.replace('{id}', encodeURIComponent(id)) : tpl
}

function windowRect(): Rect {
  const b = win!.getBounds()
  return { x: b.x, y: b.y, width: b.width, height: b.height }
}

function persistPosition(): void {
  if (!win) return
  const r = windowRect()
  config.update({ position: { x: r.x, y: r.y } })
}

function defaultPosition(): { x: number; y: number } {
  const cfg = config.get()
  const size = windowSizeFor(cfg.petHeight, manifest.window)
  const d = manifest.defaults
  const area = win ? screen.getDisplayMatching(win.getBounds()).workArea : screen.getPrimaryDisplay().workArea
  return positionForCorner(d.corner, size.width, size.height, d.marginX, d.marginY, area)
}

function resetPosition(): void {
  if (!win) return
  const p = defaultPosition()
  win.setPosition(p.x, p.y)
  config.update({ position: p })
  win.webContents.send('pet:menu', { action: 'reset-position' })
}

function showWindow(): void {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function toggleWindow(): void {
  if (!win) return
  if (win.isVisible() && !win.isMinimized()) win.hide()
  else showWindow()
}

function quitApp(): void {
  isQuitting = true
  app.quit()
}

function createWindow(): void {
  const cfg = config.get()
  const size = windowSizeFor(cfg.petHeight, manifest.window)
  const saved = cfg.position
  const savedVisible = saved && screen.getAllDisplays().some((d) => isVisibleIn(saved, size.width, size.height, d.workArea))
  const pos = savedVisible ? saved! : defaultPosition()
  if (saved && !savedVisible) log('记忆的位置不在任何屏幕内，回默认角落')

  win = new BrowserWindow({
    ...size,
    x: pos.x,
    y: pos.y,
    show: false,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: cfg.alwaysOnTop,
    title: 'alma-dsh-pet',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  win.setAlwaysOnTop(cfg.alwaysOnTop, 'floating')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false })
  win.setIgnoreMouseEvents(true, { forward: true })
  ignoringMouse = true

  win.once('ready-to-show', () => win?.show())
  win.on('close', (e) => {
    // 关窗 = 藏到托盘，只有真正退出才让它关
    if (!isQuitting) {
      e.preventDefault()
      win?.hide()
    }
  })
  // 渲染层的 console 转发到终端，开发时能看到
  win.webContents.on('console-message', (e) => log(`[renderer] ${e.message}`))

  if (DEV_URL) void win.loadURL(DEV_URL)
  else void win.loadFile(join(APP_ROOT, 'dist', 'index.html'))
}

function createTray(): void {
  const icon = nativeImage.createFromPath(trayIconPath()).resize({ width: 22, height: 22 })
  tray = new Tray(icon)
  tray.setToolTip('alma-dsh-pet')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示 / 隐藏', click: toggleWindow },
      { label: '回到原位', click: resetPosition },
      { type: 'separator' },
      { label: '退出', click: quitApp },
    ]),
  )
}

function showContextMenu(sleeping: boolean): void {
  if (!win) return
  const cfg = config.get()
  Menu.buildFromTemplate([
    { label: '说一句', click: () => win?.webContents.send('pet:menu', { action: 'say' }) },
    { label: '回到原位', click: resetPosition },
    { label: sleeping ? '起来' : '睡觉', click: () => win?.webContents.send('pet:menu', { action: 'sleep-toggle' }) },
    { type: 'separator' },
    { label: '打开 Alma', click: () => void shell.openExternal(cfg.deepLinks.newThread) },
    { type: 'separator' },
    {
      label: '点击音效',
      type: 'checkbox',
      checked: cfg.clickSound,
      click: (item) => {
        const v = item.checked
        config.update({ clickSound: v })
        win?.webContents.send('pet:menu', { action: 'set-click-sound', enabled: v })
      },
    },
    {
      label: '置顶',
      type: 'checkbox',
      checked: cfg.alwaysOnTop,
      click: (item) => {
        const v = item.checked
        config.update({ alwaysOnTop: v })
        win?.setAlwaysOnTop(v, 'floating')
      },
    },
    {
      label: '开机自启',
      type: 'checkbox',
      checked: cfg.launchAtLogin,
      click: (item) => {
        const v = item.checked
        config.update({ launchAtLogin: v })
        app.setLoginItemSettings({ openAtLogin: v })
      },
    },
    { type: 'separator' },
    { label: '退出', click: quitApp },
  ]).popup({ window: win })
}

function notifyThread(id: string, title: string): void {
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body: '有新回复' })
  n.on('click', () => void shell.openExternal(threadLink(id)))
  n.show()
}

function onAlmaEvent(e: AlmaEvent): void {
  if (e.type === 'mood') config.update({ lastMood: e.mood })
  if (e.type === 'thread:updated') notifyThread(e.id, e.title)
  if (win && !win.isDestroyed()) win.webContents.send('pet:event', e)
}

let clipNames: Set<string> | null = null

/**
 * 渲染层要素材字节（做成 blob URL 喂给 video / audio，切换动画不用等读盘）。
 * 只认 manifest 里列出的片名和音效名，杜绝路径穿越。
 */
function readAsset(kind: unknown, name: unknown): ArrayBuffer {
  if (typeof name !== 'string' || !name || name.includes('/') || name.includes('\\') || name.includes('..')) {
    throw new Error('非法素材名')
  }
  let file: string
  if (kind === 'webm') {
    clipNames ??= new Set(allClipNames(manifest))
    if (!clipNames.has(name)) throw new Error(`manifest 里没有这片：${name}`)
    file = join(APP_ROOT, 'assets', 'webm', `${name}.webm`)
  } else if (kind === 'sound') {
    if (name !== manifest.sound.click) throw new Error(`manifest 里没有这个音效：${name}`)
    file = join(APP_ROOT, 'assets', 'sound', name)
  } else {
    throw new Error(`未知素材类型：${String(kind)}`)
  }
  const buf = readFileSync(file)
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

function setupWatcher(): void {
  const bridge = new CliAlmaBridge(config.get().almaBin, log)
  watcher = new Watcher(bridge, { onEvent: onAlmaEvent, log })
  watcher.start()
}

function setupIpc(): void {
  ipcMain.handle('pet:get-config', () => config.get())
  ipcMain.handle('pet:get-manifest', () => manifest)
  ipcMain.handle('pet:read-asset', (_e, kind: unknown, name: unknown) => readAsset(kind, name))
  ipcMain.handle('pet:get-bounds', () => windowRect())
  ipcMain.handle('pet:get-display-area', () => {
    const d = screen.getDisplayMatching(win!.getBounds())
    return d.workArea
  })
  ipcMain.on('pet:set-position', (_e, pos: unknown) => {
    if (!win || typeof pos !== 'object' || pos === null) return
    const { x, y } = pos as { x?: unknown; y?: unknown }
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return
    win.setPosition(Math.round(x), Math.round(y))
  })
  ipcMain.on('pet:persist-position', () => persistPosition())
  ipcMain.on('pet:set-ignore', (_e, ignore: unknown) => {
    const v = ignore === true
    if (!win || v === ignoringMouse) return
    ignoringMouse = v
    win.setIgnoreMouseEvents(v, { forward: true })
  })
  ipcMain.on('pet:open-thread', (_e, id: unknown) => {
    if (typeof id === 'string' && id) void shell.openExternal(threadLink(id))
  })
  ipcMain.on('pet:open-alma', () => void shell.openExternal(config.get().deepLinks.newThread))
  ipcMain.on('pet:context-menu', (_e, opts: unknown) => showContextMenu((opts as { sleeping?: unknown } | null)?.sleeping === true))
  ipcMain.on('pet:alma-sleep', () => void watcher.requestSleep())
  ipcMain.on('pet:alma-wake', () => void watcher.requestWake())
}

async function boot(): Promise<void> {
  app.setName('alma-dsh-pet')
  app.setPath('userData', join(app.getPath('appData'), 'alma-dsh-pet'))
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

  await app.whenReady()
  if (process.platform === 'darwin') app.dock?.hide()

  manifest = parseManifest(JSON.parse(readFileSync(join(APP_ROOT, 'assets', 'manifest.json'), 'utf8')))
  config = new ConfigStore(join(app.getPath('userData'), 'config.json'), log)
  log(`配置文件：${join(app.getPath('userData'), 'config.json')}`)

  // 只有开着开机自启才去同步系统设置；没签名的开发实例调这个会报 Operation not permitted
  if (config.get().launchAtLogin) app.setLoginItemSettings({ openAtLogin: true })
  createWindow()
  createTray()
  setupIpc()
  setupWatcher()

  app.on('second-instance', showWindow)
  app.on('activate', showWindow)
  app.on('before-quit', () => {
    isQuitting = true
    persistPosition()
    watcher.stop()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  void boot().catch((err) => {
    console.error('[alma-dsh-pet] 启动失败：', err)
    app.quit()
  })
}

// 开发时用 Cmd+R 刷渲染层；主进程改了需要重启 `npm run dev`
app.on('web-contents-created', (_e, contents) => {
  contents.on('before-input-event', (event, input) => {
    if (DEV_URL && input.type === 'keyDown' && input.meta && input.key.toLowerCase() === 'r') {
      contents.reload()
      event.preventDefault()
    }
  })
})
