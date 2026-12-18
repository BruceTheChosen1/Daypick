const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')
const { Service } = require('../app/service.cjs')
const m = require('../app/model.cjs')
const appFile = (name) => fs.readFileSync(path.join(__dirname, '../app', name), 'utf8')
const flush = () => new Promise((done) => setImmediate(done))
async function mount(t, run, preferred = ['zh-CN']) {
  const dom = new JSDOM(appFile('index.html'), {
    runScripts: 'outside-only',
    url: 'https://daypick.invalid/',
  })
  const w = dom.window
  Object.defineProperty(w.navigator, 'languages', { value: preferred })
  t.after(() => w.close())
  const timers = []
  const set = w.setTimeout.bind(w)
  w.setTimeout = (fn, ms, ...args) => (ms === 30000 || ms === 5000 ? timers.push(fn) : set(fn, ms, ...args))
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  w.structuredClone = structuredClone
  w.daypick = { run: async (type, p) => structuredClone(await run(type, structuredClone(p))) }
  w.eval([...w.document.scripts].map((script) => appFile(script.getAttribute('src'))).join('\n;\n'))
  await flush()
  const $ = (q) => w.document.querySelector(q)
  const click = async (q) => {
    assert.ok($(q), q)
    $(q).click()
    await flush()
  }
  const submit = async () => {
    await click('dialog [type=submit]')
  }
  return { w, $, click, submit, timers }
}
test('create, tag, complete, filter and browse four views with untrusted titles', async (t) => {
  const svc = new Service(null, () => {})
  const { w, $, click, submit } = await mount(t, svc.run.bind(svc))
  assert.ok($('.avatar svg'))
  assert.equal(w.document.querySelectorAll('.card').length, 5)
  await click('.title [data-a=add]')
  $('input[name=title]').value = '验收 <img src=x> & 记录'
  $('#tag').value = '联调'
  await submit()
  assert.equal($('dialog').open, false)
  assert.equal($('.card b').textContent, '验收 <img src=x> & 记录')
  assert.equal($('.card .tag').textContent, '联调')
  assert.equal($('.card img'), null)
  await click('.card .checkbox')
  assert.equal(svc.state.lines[0].branches[0].tasks[0].status, 2)
  $('#search').value = '验收'
  $('#search').dispatchEvent(new w.Event('input', { bubbles: true }))
  assert.equal(w.document.querySelectorAll('.card').length, 1)
  assert.ok($('.card.done'))
  for (const [mode, view] of [
    ['calendar', '.calendar'],
    ['heat', '.heat'],
    ['graph', '.grid'],
    ['board', '.board'],
  ]) {
    await click('nav [data-v=' + mode + ']')
    assert.ok($(view))
  }
  await click('[data-a=stories]')
  await click('[data-a=createStory]')
  $('[name=name]').value = '本机'
  await submit()
  assert.equal($('.card'), null)
  assert.equal(svc.state.lines.length, 2)
})
test('device sign-in returns no secrets to the page and repository selection requires confirmation', async (t) => {
  const me = { id: 31, login: 'tester' }
  const svc = new Service(
    null,
    () => {},
    'demo',
    async (url) => {
      if (url.endsWith('/device/code'))
        return Response.json({
          user_code: 'TEST-ONLY',
          device_code: 'fixture',
          expires_in: 600,
          interval: 5,
          verification_uri: 'https://github.com/login/device',
        })
      if (url.endsWith('/access_token'))
        return Response.json({ token_type: 'bearer', scope: 'repo,read:org', access_token: 'fixture' })
      if (url.endsWith('/user')) return Response.json(me)
      throw Error('Unexpected URL')
    },
  )
  let opened = false,
    shared = false
  const { click, $, submit, timers } = await mount(t, async (type, p) => {
    if (type === 'openDevice') {
      opened = true
      return {}
    }
    if (type === 'catalog') return { items: [], head: '' }
    if (type === 'publish') {
      assert.equal(p.repo, 'team/one')
      assert.equal(p.confirm, true)
      shared = true
      return {}
    }
    const result = await svc.run(type, p)
    assert.ok(!JSON.stringify(result).includes('fixture'))
    return result
  })
  await click('.avatar')
  await submit()
  assert.equal($('.code').textContent, 'TEST-ONLY')
  assert.ok(opened)
  svc.flow.next = 0
  svc.state.repos.push({ name: 'team/one', id: 2, write: true, private: true, pass: 'fixture' })
  await timers.shift()()
  assert.equal($('.avatar').textContent, 'T')
  await click('dialog [data-a=repos]')
  await click('[data-a=manage]')
  await click('[data-a=choose]')
  assert.equal($('[data-a=join]'), null)
  await click('[data-a=share]')
  assert.equal(shared, false)
  await click('dialog [data-a=close]')
  assert.equal(shared, false)
  await click('aside [data-a=repos]')
  await click('[data-a=manage]')
  await click('[data-a=choose]')
  await click('[data-a=share]')
  await submit()
  assert.equal(shared, true)
})
test('idle sync follows edited story across switches and ignores private edits', async (t) => {
  const state = m.seed(),
    other = m.line('私人故事'),
    ops = []
  const id = state.selected
  state.lines.push(other)
  state.links.push({ id, repo: 'demo/one', dirty: false })
  const svc = new Service(state, () => {})
  const { click, timers, submit, $ } = await mount(t, async (type, p) => {
    if (type === 'sync') {
      ops.push(p)
      return {}
    }
    return svc.run(type, p)
  })
  await click('.card .checkbox')
  await click('[data-a=stories]')
  await click('[data-a=selectStory][data-v="' + other.id + '"]')
  assert.equal(svc.state.selected, other.id)
  await click('.title [data-a=add]')
  $('[name=title]').value = '只保留在本机'
  await submit()
  assert.equal(svc.state.lines[1].branches[0].tasks[0].title, '只保留在本机')
  assert.equal(timers.length, 1)
  await timers[0]()
  assert.deepEqual(ops, [{ story: id, line: id, repo: 'demo/one' }])
  assert.equal(svc.state.selected, other.id)
})

test('inspector previews text, flushes on navigation and opens read-only history', async (t) => {
  const svc = new Service(null, () => {})
  const { w, $, click } = await mount(t, svc.run.bind(svc))
  await click('.card')
  const title = $('#inspector [name=title]')
  assert.ok(title)
  title.value = '即时预览'
  title.dispatchEvent(new w.Event('input', { bubbles: true }))
  assert.equal($('.card b').textContent, '即时预览')
  await click('nav [data-v=graph]')
  assert.equal(svc.state.lines[0].events.at(-1).task.title, '即时预览')
  assert.equal(w.document.querySelectorAll('.point').length, 5)
  await click('[data-a=history]')
  await click('dialog [data-a=snapshot]')
  assert.ok($('dialog').textContent.includes('即时预览'))
  assert.equal($('dialog input'), null)
})
test('archive last line from its menu, inspect snapshots and start another', async (t) => {
  const l = m.line('验收')
  m.edit(l, l.branches[0], null, { title: '已完成', status: 2, day: m.day() })
  const svc = new Service({ ...m.seed(), lines: [l], selected: l.id }, () => {})
  const { $, click, submit } = await mount(t, svc.run.bind(svc))
  await click('[data-a=lineMenu]')
  await click('[data-a=finish]')
  await submit()
  assert.ok($('.empty'))
  assert.equal($('.board'), null)
  await click('[data-a=archive]')
  await click('[data-a=snapshot]')
  assert.ok($('dialog').textContent.includes('只读'))
  await click('dialog [data-a=close]')
  await click('.empty [data-a=newLine]')
  $('dialog [name=name]').value = '新主线'
  await submit()
  assert.ok($('.board'))
  assert.equal($('.card'), null)
})
test('calendar modes ignore board priority and heatmap counts coverage once per task', async (t) => {
  const l = m.line('验收')
  const people = [
    { id: 1, login: 'a' },
    { id: 2, login: 'b' },
  ]
  m.edit(l, l.branches[0], null, {
    title: '跨天',
    day: m.day(1),
    assignee: people[0],
    additionalAssignees: people.slice(1),
  })
  m.edit(l, l.branches[0], null, { title: '当天', day: m.day(), priority: 0 })
  const svc = new Service({ ...m.seed(), lines: [l], selected: l.id }, () => {})
  const { w, $, click } = await mount(t, svc.run.bind(svc))
  await click('nav [data-v=heat]')
  const cell = $('.cell[data-v="' + m.day() + '"]')
  assert.equal(cell.title, m.day() + ' · 2 个任务')
  assert.ok(cell.classList.contains('level1'))
  await click('.cell[data-v="' + m.day() + '"]')
  assert.equal(w.document.querySelectorAll('.results .card').length, 3)
  await click('[data-a=group][data-v=status]')
  assert.equal(w.document.querySelectorAll('.results .card').length, 2)
  $('#priority').value = '2'
  $('#priority').dispatchEvent(new w.Event('change', { bubbles: true }))
  assert.equal($('.card'), null)
  await click('nav [data-v=calendar]')
  await click('[data-a=calendarMode][data-v=week]')
  assert.equal(w.document.querySelectorAll('.date').length, 168)
  await click('[data-a=calendarMode][data-v=day]')
  assert.equal(w.document.querySelectorAll('.date').length, 24)
  await click('.taskmini')
  assert.equal($('#inspector [name=title]').value, '当天')
})

test('language choice stays on device, preserves names, status IDs and drafts', async (t) => {
  const svc = new Service(null, () => {})
  svc.state.lines[0].name = '看板'
  const before = structuredClone(svc.state)
  const { w, $, click } = await mount(t, svc.run.bind(svc))
  await click('.column .plus')
  $('dialog input[name=title]').value = '测试草稿'
  await click('dialog [data-a=close]')
  await click('[data-a=language]')
  await click('[data-a=changeLanguage][data-v=en]')
  assert.equal(w.localStorage.getItem('interfaceLanguage'), 'en')
  assert.equal($('.brand').textContent, 'Board')
  assert.equal($('.story b').textContent, '看板')
  assert.equal($('.heading').textContent, 'To Do')
  await click('.column .plus')
  assert.equal($('dialog input[name=title]').value, '测试草稿')
  await click('dialog [data-a=close]')
  await click('[data-a=language]')
  await click('[data-a=changeLanguage][data-v=zh-Hant]')
  assert.equal($('.heading').textContent, '待處理')
  assert.deepEqual(svc.state, before)
})
test('changing the path in the inspector moves the original task to a sibling line', async (t) => {
  const state = m.seed()
  const line = m.line(state.lines[0].name, state.selected, '第二主线')
  state.lines.push(line)
  const svc = new Service(state, () => {})
  const { w, $, click } = await mount(t, svc.run.bind(svc))
  const title = $('.card b').textContent
  await click('.card')
  const target = $('#inspector select[name=destination]')
  target.value = JSON.stringify([line.id, 'main'])
  target.dispatchEvent(new w.Event('change', { bubbles: true }))
  await click('#inspector [data-a=hideDetails]')
  assert.equal(svc.state.selected, line.id)
  assert.equal(svc.state.lines[1].branches[0].tasks[0].title, title)
  assert.equal($('.card b').textContent, title)
  assert.equal(svc.state.lines[0].events.at(-1).kind, '移出')
})
test('column drag, task reorder and calendar drop persist on the original branch', async (t) => {
  const svc = new Service(null, () => {})
  const { w, $, click } = await mount(t, svc.run.bind(svc))
  async function drop(from, to) {
    const source = $(from),
      dest = $(to)
    function send(el, type) {
      el.dispatchEvent(
        Object.assign(new w.Event(type, { bubbles: true, cancelable: true }), {
          clientY: -1,
          dataTransfer: { setData() {} },
        }),
      )
    }
    send(source, 'dragstart')
    send(dest, 'dragover')
    send(dest, 'drop')
    await flush()
  }
  await drop('[data-column="0"] .coltitle', '[data-column="2"]')
  assert.deepEqual(svc.state.lines[0].columnOrder, [1, 2, 0])
  const title = $('[data-column="0"] article:last-child b').textContent
  await drop('[data-column="0"] article:last-child', '[data-column="0"] article:first-child')
  assert.equal($('[data-column="0"] article:first-child b').textContent, title)
  await click('nav [data-v=calendar]')
  const target = m.day(new Date().getDate() === 1 ? 1 : -1)
  const task = svc.state.lines[0].branches[0].tasks.find((t) => t.title === title)
  await drop('.taskmini[title="' + title + '"]', '.date[data-day="' + target + '"]')
  assert.equal(svc.state.lines[0].branches[0].tasks.find((t) => t.id === task.id).day, target)
})

test('system languages, translated first launch, full messages and placeholder order', () => {
  const { translate, resolveLanguage, translations } = require('../app/i18n.js')
  for (const [tags, expected] of [
    [['zh_CN'], 'zh-Hans'],
    [['zh-HK'], 'zh-Hant'],
    [['zh-MO'], 'zh-Hant'],
    [['zh-TW'], 'zh-Hant'],
    [['zh-Hans-HK'], 'zh-Hans'],
    [['zh-Hant-CN'], 'zh-Hant'],
    [['fr-FR', 'zh-SG'], 'zh-Hans'],
    [['en-US', 'zh-TW'], 'en'],
    [['fr-FR'], 'en'],
  ])
    assert.equal(resolveLanguage('system', tags), expected)
  assert.equal(resolveLanguage('zh-Hant', ['en-US']), 'zh-Hant')
  for (const [key, values] of Object.entries(translations)) {
    const slots = (s) => (s.match(/\{\d+\}/g) || []).sort()
    assert.ok(values.length >= 2 && values.every(Boolean), key)
    for (const value of values) assert.deepEqual(slots(value), slots(key), key)
    assert.doesNotMatch(values[0], /\p{Script=Han}/u, key)
  }
  for (const file of ['client.js', 'panels.js', 'views.js', 'localization.js', 'main.cjs']) {
    for (const [, key] of appFile(file).matchAll(/\bL\('([^']+)'/g))
      assert.ok(Object.hasOwn(translations, key), key)
  }
  const en = (key, ...args) => translate('en', key, ...args)
  const seed = m.seed(en)
  assert.equal(seed.lines[0].name, 'Quick Start')
  assert.equal(seed.lines[0].branches[1].name, 'Work across devices')
  for (const b of seed.lines[0].branches)
    for (const task of b.tasks)
      assert.doesNotMatch(task.title + task.notes + task.tags[0].name, /\p{Script=Han}/u)
  assert.equal(en('{0} 个任务', 1), '1 task')
  assert.equal(en('{0} 个任务', 2), '2 tasks')
  assert.equal(
    en('从 {0} 加入「{1}」？不会上传其他故事。', 'alice/demo', '{0} $& 会议'),
    'Join “{0} $& 会议” from alice/demo? No other stories will be uploaded.',
  )
})
test('system language, saved override, localized errors and unchanged activity after switching', async (t) => {
  const { translate } = require('../app/i18n.js')
  const svc = new Service(
    m.seed((key) => translate('en', key)),
    () => {},
  )
  const before = structuredClone(svc.state)
  const { w, $, click } = await mount(t, svc.run.bind(svc), ['fr-FR', 'en-US'])
  assert.equal($('.brand').textContent, 'Board')
  assert.equal($('[data-a=language]').getAttribute('aria-label'), 'Language')
  await click('[data-a=history]')
  assert.doesNotMatch($('dialog').textContent, /\p{Script=Han}/u)
  await click('dialog [data-a=close]')
  await click('[data-a=lineMenu]')
  await click('[data-a=finish]')
  assert.equal($('#toast').textContent, 'Complete all branches and tasks manually first.')
  await click('dialog [data-a=close]')
  await click('[data-a=language]')
  assert.equal($('[data-v=system]').getAttribute('aria-pressed'), 'true')
  await click('[data-a=changeLanguage][data-v=zh-Hant]')
  assert.equal(w.document.documentElement.lang, 'zh-Hant')
  assert.equal($('.story b').textContent, 'Quick Start')
  await click('[data-a=language]')
  await click('[data-a=changeLanguage][data-v=system]')
  assert.equal($('.brand').textContent, 'Board')
  assert.deepEqual(svc.state, before)
})
test('native language preference takes precedence and a failed save leaves the original language intact', async (t) => {
  const svc = new Service(null, () => {})
  const { w, $, click } = await mount(t, async (type, p) => ({
    ...(await svc.run(type, p)),
    locale: { choice: 'zh-Hant', preferred: ['en-US'] },
  }))
  assert.equal($('[data-a=language]').title, '介面語言')
  w.daypick.setLanguage = async () => ({ error: '无法保存语言偏好。' })
  await click('[data-a=language]')
  await click('[data-a=changeLanguage][data-v=en]')
  assert.equal($('#toast').textContent, '無法儲存語言偏好。')
  assert.equal($('dialog').open, true)
  assert.equal(w.document.documentElement.lang, 'zh-Hant')
  w.daypick.setLanguage = async (choice) => {
    assert.equal(choice, 'system')
    return { preferred: ['en-US'] }
  }
  await click('[data-a=changeLanguage][data-v=system]')
  assert.equal(w.document.documentElement.lang, 'en')
  assert.equal(w.localStorage.length, 0)
})

test('Windows main process persists the language separately across launches and localizes native dialogs', async (t) => {
  const { EventEmitter } = require('node:events')
  const { createRequire } = require('node:module')
  const os = require('node:os')
  const { runInNewContext } = require('node:vm')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daypick-language-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const appDir = path.resolve(__dirname, '../app')
  const requireApp = createRequire(path.join(appDir, 'main.cjs'))
  let filterName
  async function launch() {
    const app = Object.assign(new EventEmitter(), {
      requestSingleInstanceLock: () => true,
      whenReady: async () => {},
      getPath: () => dir,
      getPreferredSystemLanguages: () => ['en-GB'],
      setAppUserModelId: () => {},
    })
    let receiver, frame, sender
    class Window extends EventEmitter {
      constructor() {
        super()
        this.webContents = sender = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} })
      }
      removeMenu() {}
      loadURL(url) {
        sender.mainFrame = frame = { url }
      }
    }
    const electron = {
      app,
      BrowserWindow: Window,
      session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
      ipcMain: {
        on() {},
        handle(key, handler) {
          receiver = handler
        },
      },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(s),
        decryptString: (b) => b.toString(),
      },
      dialog: {
        showOpenDialog: async (_, opts) => {
          filterName = opts.filters[0].name
          return { canceled: true }
        },
        showErrorBox: (_, msg) => assert.fail(msg),
      },
    }
    runInNewContext(appFile('main.cjs'), {
      __dirname: appDir,
      require: (name) =>
        name === 'electron'
          ? electron
          : name === './config.json'
            ? { clientId: 'fixture' }
            : requireApp(name),
    })
    await flush()
    return (type, p) => receiver({ sender, senderFrame: frame }, type, p)
  }
  let run = await launch()
  const original = await run('state')
  assert.equal(original.locale.choice, 'system')
  assert.equal(original.data.lines[0].name, 'Quick Start')
  const workspace = path.join(dir, 'workspace.dat')
  const bytes = fs.readFileSync(workspace)
  await run('setLanguage', { choice: 'zh-Hant' })
  assert.ok((await run('setLanguage', { choice: 'bad' })).error)
  run = await launch()
  const next = await run('state')
  assert.equal(next.locale.choice, 'zh-Hant')
  assert.deepEqual(next.data, original.data)
  assert.deepEqual(fs.readFileSync(workspace), bytes)
  await run('import')
  assert.equal(filterName, 'Daypick 加密備份')
})
