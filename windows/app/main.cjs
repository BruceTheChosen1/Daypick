'use strict'
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { Service } = require('./service.cjs')
const { seal } = require('./sync.cjs')
const { languages, resolveLanguage, translate, translations } = require('./i18n.js')
const { check, validate } = require('./model.cjs')
const { clientId } = require('./config.json')
const entry = pathToFileURL(path.join(__dirname, 'index.html')).href
let win
let choice = 'system'
const preferred = () => app.getPreferredSystemLanguages()
const L = (key, ...args) => translate(resolveLanguage(choice, preferred()), key, ...args)
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app.on('window-all-closed', () => app.quit())
  app
    .whenReady()
    .then(start)
    .catch(() => {
      dialog.showErrorBox(
        'Daypick',
        L('无法解锁或读取本机工作区。请使用原 Windows 用户登录，检查磁盘权限。原文件已保留。'),
      )
      app.quit()
    })
}
function start() {
  const preferences = path.join(app.getPath('userData'), 'interface-language.txt')
  try {
    const saved = fs.readFileSync(preferences, 'utf8').trim()
    if (languages.includes(saved)) choice = saved
  } catch {
    /* A missing preference must not block opening a workspace. */
  }
  check(safeStorage.isEncryptionAvailable())
  const file = path.join(app.getPath('userData'), 'workspace.dat')
  const data = fs.existsSync(file) ? JSON.parse(safeStorage.decryptString(fs.readFileSync(file))) : null
  if (data) validate(data.lines)
  function save(state) {
    const bytes = safeStorage.encryptString(JSON.stringify(state))
    const tmp = file + '.tmp'
    try {
      fs.writeFileSync(tmp, bytes, { flush: true })
      fs.renameSync(tmp, file)
    } catch {
      throw Error('保存失败，请确认磁盘空间及写入权限。')
    }
  }
  const folder = path.join(app.getPath('userData'), 'backups')
  const versions = () =>
    fs.existsSync(folder)
      ? fs
          .readdirSync(folder)
          .filter((f) => /^\d{13}-[a-f0-9-]{36}\.dat$/.test(f))
          .sort()
          .reverse()
      : []
  function backup(lines) {
    fs.mkdirSync(folder, { recursive: true })
    const name = Date.now() + '-' + require('node:crypto').randomUUID() + '.dat'
    fs.writeFileSync(path.join(folder, name), safeStorage.encryptString(JSON.stringify({ lines })), {
      flag: 'wx',
      flush: true,
    })
    for (const f of versions().slice(10)) fs.unlinkSync(path.join(folder, f))
  }
  const service = new Service(data, save, clientId, undefined, backup, L)
  if (!data) save(service.state)
  app.setAppUserModelId('app.daypick.windows')
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  win = new BrowserWindow({
    width: 1320,
    height: 850,
    minWidth: 1010,
    minHeight: 670,
    title: 'Daypick',
    autoHideMenuBar: true,
    backgroundColor: '#f7f7f8',
    icon: path.join(__dirname, 'icon.png'),
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  win.removeMenu()
  let loaded = false
  win.webContents.once('did-finish-load', () => {
    loaded = true
  })
  win.on('close', (event) => {
    if (!loaded || win.webContents.isCrashed()) return
    event.preventDefault()
    win.webContents.send('daypick-close')
  })
  ipcMain.on('daypick-ready', (event) => {
    if (
      event.sender === win.webContents &&
      event.senderFrame === win.webContents.mainFrame &&
      event.senderFrame.url === entry
    )
      win.destroy()
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
  ipcMain.handle('daypick', async (event, type, p = {}) => {
    try {
      check(
        event.sender === win.webContents &&
          event.senderFrame === win.webContents.mainFrame &&
          event.senderFrame.url === entry,
      )
      if (type === 'state')
        return { ...(await service.run('state')), locale: { choice, preferred: preferred() } }
      if (type === 'setLanguage') {
        check(languages.includes(p.choice))
        try {
          fs.writeFileSync(preferences, p.choice, { flush: true })
          choice = p.choice
          return { preferred: preferred() }
        } catch {
          return { error: '无法保存语言偏好。' }
        }
      }
      if (type === 'openDevice') {
        await shell.openExternal('https://github.com/login/device')
        return {}
      }
      if (type === 'versions') return { versions: versions() }
      if (type === 'backup') {
        let lines = service.state.lines
        if (p.version !== undefined) {
          check(versions().includes(p.version), '备份不存在。')
          lines = validate(
            JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(folder, p.version)))).lines,
          )
        }
        const bytes = await seal(lines, p.pass)
        const target = await dialog.showSaveDialog(win, {
          defaultPath: 'Daypick-' + new Date().toISOString().slice(0, 10) + '.enc',
          filters: [{ name: L('Daypick 加密备份'), extensions: ['enc'] }],
        })
        if (target.canceled) return { canceled: true }
        fs.writeFileSync(target.filePath, bytes, { flush: true })
        return {}
      }
      if (type === 'import') {
        const src = await dialog.showOpenDialog(win, {
          properties: ['openFile'],
          filters: [{ name: L('Daypick 加密备份'), extensions: ['enc'] }],
        })
        if (src.canceled) return { canceled: true }
        check(fs.statSync(src.filePaths[0]).size <= 33554432, '备份超过 32 MB。')
        return await service.run(type, { pass: p.pass, bytes: fs.readFileSync(src.filePaths[0]) })
      }
      return await service.run(type, p)
    } catch (e) {
      const http = /^GitHub 请求失败（HTTP (\d{3})）。$/.exec(e.message)
      if (http) return { error: L('GitHub 请求失败（HTTP {0}）。', http[1]) }
      return {
        error: Object.hasOwn(translations, e.message)
          ? e.message
          : '操作未完成。请检查数据格式和网络后重试。',
      }
    }
  })
  win.once('ready-to-show', () => win.show())
  win.loadURL(entry)
}
