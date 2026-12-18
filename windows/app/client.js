'use strict'
const $ = (s) => document.querySelector(s)
const shell = $('#shell'),
  panel = $('#panel')
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const paths = {
  board: 'M3 4h18v16H3z M9 4v16 M15 4v16',
  calendar: 'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4',
  graph: 'M5 4v16 M5 15Q5 10 12 10T19 4 M16 4h3v3 M16 17h5 M18.5 14.5v5',
  heat: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  add: 'M12 5v14 M5 12h14',
  close: 'M6 6l12 12 M6 18L18 6',
  check: 'M4 12l5 5L20 6',
  person: 'M4 21a8 8 0 0116 0 M16 7a4 4 0 11-8 0a4 4 0 118 0',
  sync: 'M20 10a8 8 0 00-14-4l-3 4M3 4v6h6 M4 14a8 8 0 0014 4l3-4 M21 20v-6h-6',
  story: 'M4 5a8 8 0 018 1a8 8 0 018-1v14a8 8 0 00-8 1a8 8 0 00-8-1z M12 6v14',
  link: 'M9 15l6-6 M10 7l3-3a5 5 0 017 7l-3 3 M7 10l-3 3a5 5 0 007 7l3-3',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  sidebar: 'M3 4h18v16H3z M10 4v16',
  details: 'M3 4h18v16H3z M14 4v16',
  language: 'M3 5h12 M9 3v2 M6 8q2 5 7 7 M13 5Q11 13 3 17 M12 21l5-12 5 12 M14 17h6',
  moon: 'M20 15A9 9 0 019 4a9 9 0 1011 11Z',
  flag: 'M6 21V4q4-3 8 0t7 0v10q-4 3-8 0t-7 0',
  clock: 'M21 12a9 9 0 11-18 0 9 9 0 1118 0 M12 7v5l3 2',
  search: 'M17 10a7 7 0 11-14 0 7 7 0 1114 0 M15 15l6 6',
  dots: 'M4 12h1 M11 12h1 M18 12h1',
  archive: 'M4 8h16v12H4z M3 4h18v4H3z M10 12h4',
}
const icon = (k) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[k] + '"/></svg>'
const btn = (a, t, cls = '', v = '', tip = '') =>
  '<button type="button" class="' +
  cls +
  '" data-a="' +
  a +
  '" data-v="' +
  esc(v) +
  '" title="' +
  esc(tip) +
  '" aria-label="' +
  esc(tip || t.replace(/<[^>]+>/g, '')) +
  '">' +
  t +
  '</button>'
const ib = (a, k, title, v = '') => btn(a, icon(k), 'icon', v, title)
const row = (a, title, desc = '', v = '', k = 'next') =>
  btn(
    a,
    '<span><strong>' + esc(title) + '</strong><small>' + esc(desc) + '</small></span>' + icon(k),
    'row',
    v,
  )
const field = (label, name, value = '', type = 'text', extra = '') =>
  '<label>' +
  label +
  '<input name="' +
  name +
  '" type="' +
  type +
  '" value="' +
  esc(value) +
  '" ' +
  extra +
  '></label>'
const opt = (id, name, current) =>
  '<option value="' +
  esc(id) +
  '" ' +
  (String(current) === String(id) ? 'selected' : '') +
  '>' +
  esc(name) +
  '</option>'
const select = (title, name, html) =>
  '<label>' + title + '<select name="' + name + '">' + html + '</select></label>'
const sid = (l) => l.spaceId ?? l.id
const dateKey = (d) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
const today = () => dateKey(new Date())
const time = (n) => [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':')
const pri = []
const colors = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']
let views
let state,
  current,
  lines,
  branch = 'main',
  link,
  conn,
  cols,
  items,
  mode = 'board',
  query = '',
  filter = 'all',
  month = new Date(),
  focusDate = null
let busy = 0,
  toastTimer,
  deviceTimer,
  inLogin = false,
  drag,
  timers = new Map()
const drafts = new Map()
let saveDraft = null,
  continuous = false
let incomingIDs = new Set(),
  invitationCount = 0
function showBadges() {
  $('.sync')?.classList.toggle('badge', !!link && incomingIDs.has(link.id))
  $('.avatar')?.classList.toggle('badge', invitationCount > 0)
}
async function checkIncoming() {
  if (!state?.user) return
  const account = state.user.id
  try {
    const result = await window.daypick.run('incoming', {})
    if (account !== state.user?.id) return
    if (result.incoming) incomingIDs = new Set(result.incoming)
    if (result.invitations !== undefined) invitationCount = result.invitations
    showBadges()
  } catch {
    /* Polling never blocks local work. */
  }
}
function hideToast() {
  $('#toast').hidePopover?.()
  $('#toast').hidden = true
}
function toast(t, undo) {
  clearTimeout(toastTimer)
  $('#toast').textContent = t
  if (undo) $('#toast').insertAdjacentHTML('beforeend', btn('undo', L('撤销'), 'undo', undo))
  $('#toast').hidden = false
  $('#toast').showPopover?.()
  toastTimer = setTimeout(() => hideToast(), 3800)
}
async function run(type, p = {}, msg = '') {
  if (msg) {
    busy++
    document.body.classList.add('busy')
    if (type === 'sync') document.body.classList.add('syncing')
    toast(msg)
  }
  try {
    const result = await window.daypick.run(type, p)
    if (result.error) throw Error(L(result.error))
    if (result.locale) applyLanguage(result.locale.choice, result.locale.preferred)
    if (result.data) {
      if (type === 'sync') incomingIDs.delete(p.story)
      if (type === 'logout') {
        incomingIDs.clear()
        invitationCount = 0
      }
      if (['logout', 'disconnect', 'deleteStory', 'leaveStory', 'join', 'publish'].includes(type)) {
        const affected = new Set(
          state.links
            .filter((k) => !result.data.links.some((a) => a.id === k.id && a.repo === k.repo))
            .map((k) => k.id),
        )
        for (const id of affected) incomingIDs.delete(id)
        for (const [key, d] of drafts)
          if (affected.has(d.story) || !result.data.lines.some((a) => sid(a) === d.story)) drafts.delete(key)
      }
      state = result.data
      render()
    }
    if (result.edited) schedule(result.edited)
    if (result.undo && (type !== 'edit' || !p.task || Object.keys(p.patch).length === 1))
      toast(type === 'remove' ? L('已删除') : L('操作完成'), result.undo)
    if (type === 'answer' || (type === 'poll' && result.data)) checkIncoming()
    if (msg && $('#toast').textContent === msg) hideToast()
    return result
  } finally {
    if (msg && --busy === 0) document.body.classList.remove('busy', 'syncing')
  }
}
function schedule(id) {
  clearTimeout(timers.get(id))
  timers.set(
    id,
    setTimeout(async () => {
      const target = state.links.find((k) => k.id === id && k.dirty)
      if (!target) return
      if (panel.open || busy || locked || drag || inspector?.dirty || inspector?.pending) {
        schedule(id)
        return
      }
      try {
        const active = inspector && !inspector.readonly && link?.id === id ? inspector : null
        if (active) active.form.inert = true
        try {
          await syncStory(target)
          if (active && inspector === active) {
            const index = items.findIndex((x) => x.t.id === active.id && x.b.id === active.owner)
            closeInspector()
            if (index >= 0) editor(index)
          }
        } finally {
          if (active) active.form.inert = false
        }
      } catch (e) {
        toast(L(e.message))
      }
    }, 30000),
  )
}
async function syncStory(target) {
  const l = state.lines.find((a) => sid(a) === target.id)
  await run('sync', { story: target.id, line: l.id, repo: target.repo }, L('正在同步「{0}」…', l.name))
  toast(L('「{0}」已同步', l.name))
}
const own = planner.own
const who = (person, repo = conn) => repo?.signatures?.[person.id] || '@' + person.login
const label = (t) =>
  '<span class="tag ' + (colors.includes(t.color) ? t.color : 'blue') + '">' + esc(t.name) + '</span>'
const currentItems = () =>
  items.filter(
    ({ t }) =>
      (!['board', 'heat'].includes(mode) || filter === 'all' || String(t.priority) === filter) &&
      [
        t.title,
        t.notes,
        ...(t.tags || []).map((k) => k.name),
        ...planner.people(t).flatMap((u) => [who(u), u.login]),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
// Preserve scroll positions while an autosave redraws the same workspace.
function rememberScroll() {
  const elements = [...shell.querySelectorAll('.tree,.board,.cards,.calendar,.surface,.legend')]
  const positions = elements.map((el) => [el.scrollLeft, el.scrollTop])
  const key = shell.dataset.scope
  return () => {
    if (!key || key !== shell.dataset.scope) return
    shell.querySelectorAll('.tree,.board,.cards,.calendar,.surface,.legend').forEach((el, i) => {
      if (!positions[i]) return
      el.scrollLeft = positions[i][0]
      el.scrollTop = positions[i][1]
    })
  }
}
function render() {
  const restore = rememberScroll()
  pri.splice(0, 3, L('高'), L('中'), L('低'))
  views = { board: L('看板'), graph: L('主支线图'), heat: L('热力图'), calendar: L('日历') }
  current = state.lines.find((a) => a.id === state.selected) || state.lines[0]
  lines = state.lines.filter((a) => sid(a) === sid(current))
  if (current.lineArchivedAt) current = lines.find((l) => !l.lineArchivedAt) || current
  if (!current.branches.some((b) => b.id === branch)) branch = 'main'
  link = state.links.find((k) => k.id === sid(current))
  conn = state.repos.find((r) => r.name === link?.repo)
  cols = planner.columns(current).map(displayColumn)
  items = (current.lineArchivedAt ? [] : current.branches)
    .filter((b) => branch === 'main' || b.id === branch)
    .flatMap((b) => own(b).map((t) => ({ b, t })))
  items.sort((a, b) => a.t.rank - b.t.rank)
  const done = items.filter((x) => x.t.status === 2).length
  document.body.classList.toggle('dark', state.theme === 'dark')
  shell.innerHTML =
    '<aside><div class="brand">' +
    views[mode] +
    '</div>' +
    btn('stories', icon('story') + '<b>' + esc(current.name) + '</b>' + icon('dots'), 'story') +
    ('<div class="caption">' + L('主线与支线')) +
    ib('newLine', 'add', L('新建主线')) +
    '</div><div class="tree">' +
    treeHTML() +
    '</div><div class="bottom">' +
    btn('repos', icon('link') + '<span>' + esc(conn?.name || L('关联仓库')) + '</span>', 'asideBtn') +
    btn('backupMenu', icon('archive') + L('加密备份'), 'asideBtn') +
    btn('account', icon('person') + esc(state.user ? '@' + state.user.login : L('登录 GitHub')), 'asideBtn') +
    '</div></aside>' +
    '<section class="workspace"><header>' +
    ib('sidebar', 'sidebar', L('隐藏侧栏')) +
    '<nav>' +
    Object.entries(views)
      .map(([k, v]) => btn('view', icon(k) + (k === mode ? v : ''), k === mode ? 'on' : '', k, v))
      .join('') +
    '</nav><div class="space"></div>' +
    ib('details', 'details', L('显示任务详情')) +
    ib('history', 'archive', L('变更历史')) +
    ib('tags', 'flag', L('管理标签')) +
    ib('language', 'language', L('界面语言')) +
    ib('theme', 'moon', L('切换外观')) +
    btn('sync', icon('sync') + (link?.dirty ? L('待同步') : L('同步')), 'sync', '', L('同步当前故事')) +
    btn(
      'account',
      state.user ? esc(state.user.login[0].toUpperCase()) : icon('person'),
      'avatar',
      '',
      L('GitHub 账号'),
    ) +
    '</header>' +
    '<div class="title"><div><p>' +
    esc(current.name) +
    ' &nbsp; / &nbsp; ' +
    (link ? L('共享') : L('本机')) +
    '</p><h1>' +
    esc(
      current.lineArchivedAt
        ? L('暂无主线')
        : branch === 'main'
          ? current.lineName || L('默认主线')
          : current.branches.find((b) => b.id === branch).name,
    ) +
    '<small>' +
    done +
    ' / ' +
    items.length +
    (' ' + L('已完成') + '</small></h1></div>') +
    '<div class="space"></div><div class="search">' +
    icon('search') +
    ('<input id="search" placeholder="' + L('搜索任务') + '" value="') +
    esc(query) +
    '"></div>' +
    (branch !== 'main' ? btn('merge', L('合并到主线'), 'soft') : '') +
    '<select id="priority" ' +
    (['board', 'heat'].includes(mode) ? '' : 'hidden') +
    '>' +
    opt('all', L('全部优先级'), filter) +
    [2, 1, 0].map((i) => opt(i, pri[i], filter)).join('') +
    '</select>' +
    (current.lineArchivedAt ? '' : btn('add', icon('add') + L('新建任务'), 'primary', '0')) +
    '</div><div id="canvas"></div></section>'
  showBadges()
  draw()
  restore()
}
function card(x) {
  const { t, b } = x,
    i = items.indexOf(x),
    done = t.status === 2
  return (
    '<article draggable="true" tabindex="0" data-a="edit" data-v="' +
    i +
    '" class="card ' +
    's' +
    t.status +
    (done ? ' done' : '') +
    (inspector?.id === t.id && inspector.owner === b.id ? ' selected' : '') +
    '"><div>' +
    btn('done', done ? icon('check') : '', 'checkbox', i, L('更改完成状态')) +
    '<b>' +
    esc(t.title) +
    '</b><span class="flag p' +
    t.priority +
    '" title="' +
    pri[t.priority] +
    '">' +
    icon('flag') +
    '</span></div>' +
    (t.notes ? '<p>' + esc(t.notes) + '</p>' : '') +
    '<div class="labels">' +
    (t.tags || []).map(label).join('') +
    (b.id !== 'main' ? '<em>' + icon('graph') + esc(b.name) + '</em>' : '') +
    '</div>' +
    '<footer class="' +
    (!done && t.day && t.day < today() ? 'late' : '') +
    '">' +
    icon('clock') +
    esc(
      t.day
        ? (t.day === today() ? L('今天') : t.day.slice(5).replace('-', '/')) + ' ' + time(t.due)
        : L('无截止日期'),
    ) +
    '<span class="space"></span>' +
    (t.assignee
      ? '<small>' +
        esc(who(t.assignee)) +
        (t.additionalAssignees?.length ? ' +' + t.additionalAssignees.length : '') +
        '</small>'
      : '') +
    '</footer></article>'
  )
}
function draw() {
  const restore = rememberScroll()
  shell.dataset.scope = JSON.stringify([current.id, branch, mode, calendarMode, dateKey(month), heatYear])
  const a = currentItems()
  $('#canvas').innerHTML = current.lineArchivedAt
    ? '<div class="empty"><h2>' +
      L('所有主线已归档') +
      '</h2><p>' +
      L('你仍可在左侧查看归档记录。') +
      '</p>' +
      btn('newLine', icon('add') + L('新建主线'), 'primary') +
      '</div>'
    : { board: boardView, calendar: calendarView, heat: heatView, graph: timelineView }[mode](a)
  restore()
}

let submitAction,
  actions = {},
  loginID = 0
function closePanel() {
  saveDraft?.()
  saveDraft = null
  panel.close()
  submitAction = null
  actions = {}
  if (inLogin) {
    inLogin = false
    loginID++
    clearTimeout(deviceTimer)
    run('cancelLogin').catch(() => {})
  }
}
function popup(title, html, submit, handler, handlers = {}) {
  actions = handlers
  submitAction = handler
  panel.innerHTML =
    '<form><h2>' +
    esc(title) +
    '<span class="space"></span>' +
    ib('close', 'close', L('关闭')) +
    '</h2><section>' +
    html +
    '</section>' +
    (submit
      ? '<div class="foot">' +
        btn('close', L('取消'), 'soft') +
        '<button class="primary" type="submit">' +
        esc(submit) +
        '</button></div>'
      : '') +
    '</form>'
  if (!panel.open) panel.showModal()
  panel.querySelector('input:not([type=checkbox]):not([type=hidden])')?.focus()
}
function confirmAction(title, body, action, fn) {
  popup(title, '<p class="notice">' + esc(body) + '</p>', action, async () => {
    await fn()
    closePanel()
  })
}
function namesForm(type, title, parent, line = current.id) {
  popup(title, field(L('名称'), 'name', '', 'text', 'required maxlength="100"'), L('创建'), async (f) => {
    const r = await run(type, { name: f.get('name'), parent, line })
    closePanel()
    branch = r.branch || 'main'
    query = ''
    filter = 'all'
    render()
  })
}
function editor(i, status = 0, day = today(), due = 1439) {
  if (current.lineArchivedAt) return toast(L('请先新建主线。'))
  const source = current.id
  const draftKey = JSON.stringify([source, branch, status])
  const draft = !items[i] && drafts.get(draftKey)
  const x = items[i],
    t = x?.t,
    b = x?.b || current.branches.find((b) => b.id === branch)
  let tags = structuredClone(t?.tags || draft?.tags || []),
    assigned = t?.assignee ? [t.assignee, ...(t.additionalAssignees || [])] : draft?.assigned || [],
    changed = !!draft?.assigned?.length
  const presets = [...planner.catalog(lines, L).entries.values()].map((e) => e.tag)
  const taglist = () =>
    ($('#taglist').innerHTML = tags.map((t, i) => btn('untag', label(t) + ' ×', 'small', i)).join(''))
  function people(list) {
    $('#assignees').innerHTML =
      '<input id="personSearch" placeholder="' +
      L('搜索署名或 GitHub 用户名') +
      '">' +
      (list
        .map(
          (u) =>
            '<label class="option" data-login="' +
            esc(u.login) +
            '"><input type="checkbox" value="' +
            u.id +
            '" ' +
            (assigned.some((m) => m.id === u.id) ? 'checked' : '') +
            '>' +
            esc(who(u)) +
            '</label>',
        )
        .join('') || L('暂无协作者'))
    filterPeople('#personSearch', '#assignees .option')
    $('#assignees').onchange = () => {
      changed = true
      assigned = list.filter((u) => $('#assignees').querySelector('input[value="' + u.id + '"]').checked)
    }
  }
  function addTag() {
    const name = $('#tag').value.trim()
    if (!name) return
    tags = tags.filter((t) => t.name.toLowerCase() !== name.toLowerCase())
    tags.push({ name, color: $('#color').value })
    $('#tag').value = ''
    taglist()
    inspector?.changed()
  }
  const show = t ? (...args) => inspect(...args, t, b) : popup
  show(
    t ? L('任务详情') : L('新建任务'),
    field(
      L('任务名称'),
      'title',
      t?.title || '',
      'text',
      'required maxlength="500" placeholder="' + L('要完成什么？') + '"',
    ) +
      '<div class="pair">' +
      select(
        L('主线 / 支线'),
        'destination',
        lines
          .filter((l) => !l.lineArchivedAt)
          .flatMap((l) =>
            l.branches.map((a) =>
              opt(JSON.stringify([l.id, a.id]), pathTitle(l, a), JSON.stringify([source, b.id])),
            ),
          )
          .join(''),
      ) +
      select(L('状态'), 'status', cols.map((c) => opt(c.id, c.name, t?.status ?? status)).join('')) +
      '</div><div class="pair">' +
      field(L('截止日期'), 'day', t?.day ?? day, 'date', t && !t.day ? '' : 'required') +
      field(L('时间'), 'due', time(t?.due ?? due), 'time', 'required') +
      select(L('优先级'), 'priority', [2, 1, 0].map((v) => opt(v, pri[v], t?.priority ?? 1)).join('')) +
      '</div>' +
      ('<label>' + L('备注') + '<textarea name="notes" rows="3" placeholder="' + L('补充任务信息') + '">') +
      esc(t?.notes) +
      '</textarea></label>' +
      ('<div class="pair"><b>' + L('负责人') + '</b>') +
      btn('choose', link ? L('选择协作者') : L('关联仓库'), 'soft') +
      '</div><div id="assignees">' +
      assigned.map((u) => esc(who(u))).join('、') +
      '</div>' +
      ('<div id="taglist"></div><div class="pair"><input id="tag" maxlength="36" placeholder="' +
        L('标签名称') +
        '" list="labels"><datalist id="labels">') +
      presets.map((v) => opt(v.name, v.name)).join('') +
      '</datalist>' +
      '<select id="color">' +
      colors
        .map((v, j) =>
          opt(v, [L('红色'), L('橙色'), L('黄色'), L('绿色'), L('青色'), L('蓝色'), L('紫色'), L('粉色')][j]),
        )
        .join('') +
      '</select>' +
      ib('tag', 'add', L('添加标签')) +
      '</div>' +
      (t
        ? '<div class="pair">' +
          (b.id === 'main' ? btn('child', L('从任务新建支线'), 'muted') : '') +
          btn('remove', L('删除任务'), 'danger') +
          '</div>'
        : ''),
    t ? null : L('创建任务'),
    async (f) => {
      const again = continuous
      if (!t) addTag()
      const [h, min] = f.get('due').split(':').map(Number)
      const patch = {
        title: f.get('title').trim(),
        notes: f.get('notes'),
        day: f.get('day'),
        due: h * 60 + min,
        status: Number(f.get('status')),
        priority: Number(f.get('priority')),
        tags: tags.length ? tags : null,
      }
      if (changed)
        Object.assign(patch, { assignee: assigned[0] || null, additionalAssignees: assigned.slice(1) })
      const [line, destinationBranch] = JSON.parse(f.get('destination'))
      if (!t) Object.assign(patch, planner.quick(patch.title, today()))
      const destination = { line, branch: destinationBranch }
      const moved = line !== source || destinationBranch !== b.id
      await run(
        'edit',
        { line: source, branch: b.id, task: t?.id, destination, patch },
        changed ? L('正在验证负责人…') : '',
      )
      changed = false
      if (!t) {
        drafts.delete(draftKey)
        saveDraft = null
        closePanel()
      }
      if (moved) {
        if (line !== source || branch !== 'main') branch = destinationBranch
        closeInspector()
        render()
        const index = items.findIndex((x) => x.b.id === destinationBranch && x.t.id === t?.id)
        if (index >= 0) editor(index)
      }
      if (!t && again) editor(-1, status, day, due)
    },
    {
      choose: async () => {
        if (!link) {
          if (!t) return toast(L('请先创建任务，再关联仓库。'))
          await flushInspector()
          closeInspector()
          if (!state.user) return login()
          popup(
            L('关联仓库'),
            state.repos
              .map((r) => row('assignRepo', r.name, L('选择此仓库以共享「{0}」', current.name), r.name))
              .join('') + row('more', L('连接其他仓库')),
            null,
            null,
            { assignRepo: chooseStory, more: repos },
          )
          return
        }
        const result = await run('people', { repo: link.repo }, L('加载协作者…'))
        people(result.people)
      },
      untag: (v) => {
        tags.splice(+v, 1)
        inspector?.changed()
        taglist()
      },
      tag: addTag,
      child: () => namesForm('fork', L('从任务新建支线'), t.id, source),
      remove: () =>
        confirmAction(
          L('删除任务'),
          L('确认删除「{0}」？', t.title) + (link ? L('同步后会影响其他协作者。') : ''),
          L('确认删除'),
          () => run('remove', { line: source, branch: b.id, task: t.id, confirm: true }),
        ),
    },
  )
  if (!t) {
    const form = panel.querySelector('form')
    if (draft) {
      for (const [key, value] of Object.entries(draft.fields)) {
        const control = form.elements.namedItem(key)
        if (control && (control.tagName !== 'SELECT' || [...control.options].some((o) => o.value === value)))
          control.value = value
      }
      $('#tag').value = draft.tag
      $('#color').value = draft.color
    }
    saveDraft = () => {
      const fields = Object.fromEntries(new FormData(form))
      if (fields.title || fields.notes || tags.length || assigned.length || $('#tag').value)
        drafts.set(draftKey, {
          story: sid(current),
          fields,
          tags,
          assigned,
          tag: $('#tag').value,
          color: $('#color').value,
        })
      else drafts.delete(draftKey)
    }
    form
      .querySelector('.foot')
      .insertAdjacentHTML('afterbegin', '<small>' + L('Ctrl + Enter 连续创建') + '</small>')
    form.onkeydown = (e) => {
      if (e.ctrlKey && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        continuous = true
        form.requestSubmit()
        continuous = false
      }
    }
  }
  taglist()
  $('#tag').onchange = () => {
    const t = presets.find((t) => t.name === $('#tag').value)
    if (t) $('#color').value = t.color
  }
  $('#tag').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      addTag()
    }
  }
}
function login() {
  popup(
    L('登录 GitHub'),
    '<p>' +
      L('通过系统浏览器登录。Daypick 将申请仓库读写和读取组织信息的权限，用于加密同步、邀请和任务指派。') +
      '</p><p>' +
      L('登录不会上传本机故事。') +
      '</p>',
    L('继续授权'),
    async () => {
      const result = await run('login', {}, L('获取登录代码…'))
      const generation = ++loginID
      inLogin = true
      popup(
        L('在 GitHub 上确认登录'),
        '<p>' +
          L('在浏览器中输入下方代码。请勿把代码发送给他人。') +
          '</p><div class="code">' +
          esc(result.code) +
          '</div>' +
          row('open', L('打开 GitHub 授权页'), 'github.com/login/device') +
          ('<p>' + L('正在等待授权…') + '</p>'),
        null,
        null,
        { open: () => run('openDevice') },
      )
      const poll = async () => {
        if (generation !== loginID) return
        try {
          const r = await run('poll')
          if (generation !== loginID) return
          if (r.wait) deviceTimer = setTimeout(poll, r.wait)
          else {
            inLogin = false
            account()
            toast(L('已登录 GitHub'))
          }
        } catch (e) {
          closePanel()
          toast(L(e.message))
        }
      }
      deviceTimer = setTimeout(poll, result.wait)
      await run('openDevice')
    },
  )
}
async function invitations() {
  const { items } = await run('invitations', {}, L('读取邀请…'))
  popup(
    L('收到的邀请'),
    items.map((i, n) => row('offer', i.repo, L('来自 @') + i.from, n)).join('') ||
      '<p>' + L('暂无仓库邀请') + '</p>',
    null,
    null,
    {
      offer: (n) => {
        const offer = items[n]
        popup(
          offer.repo,
          '<p>' +
            esc(L('来自 @{0} 的邀请。接受后仍需输入仓库口令并选择要加入的故事。', offer.from)) +
            '</p>' +
            btn('reject', L('拒绝邀请'), 'danger'),
          L('接受邀请'),
          async () => {
            await run('answer', { ...offer, accept: true, confirm: true }, L('接受邀请…'))
            if (state.repos.some((r) => r.name === offer.repo)) await chooseStory(offer.repo)
            else connect(offer.repo)
          },
          {
            reject: () =>
              confirmAction(L('拒绝邀请'), offer.repo, L('确认拒绝'), () =>
                run('answer', { ...offer, accept: false, confirm: true }, L('处理中…')),
              ),
          },
        )
      },
    },
  )
}
function account() {
  if (!state.user) return login()
  popup(
    '@' + state.user.login,
    row('invites', L('收到的邀请')) +
      row('repos', L('全部仓库'), state.repos.length + (' ' + L('个已连接'))) +
      row('renew', L('重新验证 GitHub')) +
      btn('logout', L('退出账号'), 'danger'),
    null,
    null,
    {
      invites: invitations,
      renew: login,
      logout: () =>
        confirmAction(
          L('退出 GitHub'),
          L('确认移除当前登录、仓库口令和本机共享故事？本机私人故事和 GitHub 仓库会保留。'),
          L('退出账号'),
          () => run('logout', { confirm: true }),
        ),
    },
  )
}
function repos() {
  if (!state.user) return login()
  popup(
    L('关联仓库'),
    state.repos
      .map((r) => row('manage', r.name, r.write ? L('已连接') : L('已连接 · 只读'), r.name))
      .join('') +
      row('connect', L('连接其他仓库'), L('输入仓库地址和工作区加密口令'), '', 'link') +
      row('create', L('新建私人仓库'), L('在你的 GitHub 账号下创建'), '', 'add') +
      row('invites', L('收到的邀请')),
    null,
    null,
    {
      manage,
      connect: () => connect(),
      invites: invitations,
      create: () =>
        popup(
          L('新建私人仓库'),
          field(L('仓库名称'), 'name', 'daypick-data', 'text', 'required') +
            ('<p>' + L('将创建带 README 的私人仓库。不会上传任何故事。') + '</p>'),
          L('确认创建'),
          async (f) => {
            const r = await run('create', { name: f.get('name'), confirm: true }, L('创建仓库…'))
            connect(r.name)
          },
        ),
    },
  )
}
function connect(repo = '') {
  popup(
    L('连接 GitHub 仓库'),
    field(L('所有者 / 仓库名'), 'repo', repo, 'text', 'required placeholder="owner/repository"') +
      field(L('工作区加密口令'), 'pass', '', 'password', 'required minlength="12" autocomplete="off"') +
      field(L('首次设置时再输入一次'), 'repeat', '', 'password', 'autocomplete="off"') +
      ('<p>' +
        L('已同步的仓库请使用 Mac 上的同一口令。新仓库请设置至少 12 个字符的独立口令并妥善保管。') +
        '</p>'),
    L('连接仓库'),
    async (f) => {
      const r = await run('connect', Object.fromEntries(f), L('正在验证仓库和口令…'))
      manage(r.repo)
    },
  )
}
function manage(name) {
  const r = state.repos.find((r) => r.name === name)
  popup(
    r.name,
    row('choose', L('选择故事'), L('加入已有故事或发布当前故事')) +
      row('people', L('协作者与我的署名')) +
      btn('disconnect', L('断开连接'), 'danger'),
    null,
    null,
    {
      choose: () => chooseStory(name),
      people: () => team(name),
      disconnect: () =>
        confirmAction(
          L('断开连接'),
          L('{0} 的故事将保留为本机副本，后续修改不再同步。不会删除远端内容。', name),
          L('确认断开'),
          () => run('disconnect', { repo: name, confirm: true }),
        ),
    },
  )
}
async function chooseStory(repo) {
  const r = await run('catalog', { repo }, L('读取加密故事目录…'))
  const connection = state.repos.find((x) => x.name === repo)
  const available = r.items.filter((i) => !state.links.some((k) => k.id === i.id))
  const share = !link && connection.write && !r.legacy && !r.items.some((i) => i.id === sid(current))
  const visibility = connection.private ? L('私人仓库') : L('公开仓库')
  popup(
    L('选择故事'),
    '<p>' +
      esc(repo) +
      ' · ' +
      visibility +
      '</p>' +
      (available.length
        ? '<div class="storyChoices">' +
          available
            .map(
              (i) =>
                '<label class="option"><input type="checkbox" name="join" value="' +
                esc(i.id) +
                '">' +
                esc(i.name) +
                '</label>',
            )
            .join('') +
          '</div>' +
          btn('join', L('加入故事'), 'soft')
        : '<p>' + L('暂无可加入的故事') + '</p>') +
      (share
        ? row(
            'share',
            L('发布「{0}」', current.name),
            L('将该故事的全部主线、支线、任务及历史加密共享'),
            '',
            'link',
          )
        : '') +
      (r.legacy ? '<p>' + L('旧格式仅支持读取，请先在 Mac 上升级快照。') + '</p>' : ''),
    null,
    null,
    {
      join: () => {
        const ids = [...panel.querySelectorAll('[name=join]:checked')].map((i) => i.value)
        if (!ids.length) return toast(L('请选择故事。'))
        const names = available
          .filter((a) => ids.includes(a.id))
          .map((a) => a.name)
          .join(' · ')
        confirmAction(
          L('加入故事'),
          L('从 {0} 加入「{1}」？不会上传其他故事。', repo, names),
          L('确认加入'),
          async () => {
            await run('join', { repo, ids, head: r.head, confirm: true }, L('解密并加入…'))
            branch = 'main'
            query = ''
            filter = 'all'
            render()
            toast(L('故事已加入'))
          },
        )
      },
      share: () =>
        confirmAction(
          L('确认共享'),
          L(
            '将「{0}」的全部主线、支线、任务和历史记录加密发布到{1} {2}。有口令和仓库权限的成员可以读取。',
            current.name,
            visibility,
            repo,
          ),
          L('确认发布'),
          async () => {
            await run('publish', { line: current.id, repo, head: r.head, confirm: true }, L('正在发布…'))
            toast(L('已发布当前故事'))
          },
        ),
    },
  )
}
async function team(repo) {
  const r = await run('people', { repo }, L('正在读取协作者…')),
    c = state.repos.find((x) => x.name === repo)
  popup(
    L('协作者'),
    '<p>' +
      esc(repo) +
      '</p>' +
      (c.write
        ? field(
            L('我的署名 · 保存后在仓库内共享'),
            'name',
            c.signatures?.[state.user.id] || '',
            'text',
            'maxlength="40" required',
          )
        : '') +
      ('<input id="rosterSearch" placeholder="' +
        L('搜索署名或 GitHub 用户名') +
        '"><h3>' +
        L('成员 ·') +
        ' ') +
      r.people.length +
      '</h3>' +
      r.people
        .map(
          (u) =>
            '<div class="member" data-login="' +
            esc(u.login) +
            '">' +
            esc(who(u, c)) +
            '<small>' +
            esc(roleName(u.role)) +
            '</small></div>',
        )
        .join('') +
      (c.write && c.admin
        ? btn('invite', icon('add') + L('邀请协作者'), 'soft') + btn('sent', L('已发邀请'), 'soft')
        : ''),
    c.write ? L('保存署名') : null,
    async (f) => {
      await run('signature', { repo, name: f.get('name'), confirm: true }, L('加密保存署名…'))
      closePanel()
      toast(L('署名已保存'))
    },
    {
      sent: async () => {
        const list = (await run('sent', { repo }, L('正在读取已发邀请…'))).items
        popup(
          L('已发邀请'),
          list.map((i, j) => row('revoke', '@' + i.user.login, L('撤销邀请'), j)).join('') ||
            '<p>' + L('暂无待处理邀请') + '</p>',
          null,
          null,
          {
            revoke: (j) => {
              const { id, user } = list[j]
              confirmAction(
                L('撤销邀请'),
                L('撤销 {0} 对 @{1} 的邀请？', repo, user.login),
                L('确认撤销'),
                async () => {
                  await run('revoke', { repo, id, login: user.login, confirm: true }, L('正在撤销邀请…'))
                  toast(L('邀请已撤销'))
                },
              )
            },
          },
        )
      },
      invite: () =>
        popup(
          L('邀请协作者'),
          field(L('GitHub 用户名'), 'login', '', 'text', 'required') +
            '<p>' +
            esc(L('向 {0} 邀请一名有写入权限的协作者。', repo)) +
            '</p>',
          L('核对邀请'),
          (f) => {
            const login = f.get('login')
            confirmAction(
              L('发送邀请'),
              L('授予 @{0} 对 {1} 的写入权限？', login, repo),
              L('确认发送'),
              async () => {
                await run('invite', { repo, login, confirm: true }, L('发送邀请…'))
                toast(L('邀请已提交'))
              },
            )
          },
        ),
    },
  )
  filterPeople('#rosterSearch', '.member')
}
function filterPeople(input, selector) {
  $(input).oninput = (e) => {
    const q = e.target.value.toLowerCase().trim().replace(/^@/, '')
    for (const el of document.querySelectorAll(selector))
      el.hidden = !(el.textContent + ' ' + el.dataset.login).toLowerCase().includes(q)
  }
}
function backupMenu() {
  const backup = (type, version) =>
    popup(
      type === 'backup' ? L('导出加密备份') : L('从备份导入'),
      field(L('加密口令'), 'pass', '', 'password', 'minlength="12" required') +
        (type === 'backup'
          ? field(L('确认口令'), 'repeat', '', 'password', 'required') +
            ('<p>' + L('将导出所有故事，不含账号凭据。') + '</p>')
          : '<p>' + L('仅添加本机尚不存在的故事。编号重复时取消整次导入。') + '</p>'),
      L('选择文件'),
      async (f) => {
        if (type === 'backup' && f.get('pass') !== f.get('repeat')) return toast(L('两次口令不一致'))
        const r = await run(type, { pass: f.get('pass'), version }, L('处理加密备份…'))
        if (!r.canceled) {
          closePanel()
          toast(L('操作完成'))
        }
      },
    )
  popup(
    L('加密备份'),
    row('export', L('导出全部故事'), L('保存为 Daypick .enc 文件')) +
      row('versions', L('导出同步前备份'), L('最近 10 份自动备份，仅保存在本机')) +
      row('load', L('导入加密备份'), L('兼容 Mac 版的本地加密备份')),
    null,
    null,
    {
      export: () => backup('backup'),
      load: () => backup('import'),
      versions: async () => {
        const { versions } = await run('versions')
        popup(
          L('同步前备份'),
          versions
            .map((v) =>
              row('version', new Date(Number(v.slice(0, 13))).toLocaleString(language), L('导出加密副本'), v),
            )
            .join('') || '<p>' + L('暂无自动备份') + '</p>',
          null,
          null,
          { version: (v) => backup('backup', v) },
        )
      },
    },
  )
}

async function changeLine(id, b = 'main') {
  branch = b
  query = ''
  filter = 'all'
  await run('select', { line: id })
  closePanel()
}
function dispatch(a, v) {
  if (a === 'close') return closePanel()
  if (panel.open && Object.hasOwn(actions, a)) return actions[a](v)
  switch (a) {
    case 'lineMenu':
      return lineMenu(JSON.parse(v))
    case 'storyMenu':
      return storyMenu(v)
    case 'merge':
      return mergePanel()
    case 'column':
      return columnPanel(v)
    case 'tags':
      return tagsPanel()
    case 'history':
      return historyPanel()
    case 'archive':
      return archivePanel(JSON.parse(v))
    case 'pastTask': {
      const [id, task] = JSON.parse(v)
      return inspectSnapshot(current.history.find((b) => b.id === id).tasks.find((t) => t.id === task))
    }
    case 'hideDetails':
      closeInspector()
      draw()
      return
    case 'calendarMode':
      calendarMode = v
      draw()
      return
    case 'group':
      grouping = v
      draw()
      return
    case 'undo':
      hideToast()
      return run('undo', { token: v })
    case 'sidebar':
      document.body.classList.toggle('collapsed')
      break
    case 'details': {
      const i = items.indexOf(currentItems()[0])
      if (i >= 0) editor(i)
      else toast(L('没有匹配的任务'))
      break
    }
    case 'account':
      return account()
    case 'backupMenu':
      return backupMenu()
    case 'repos':
      return repos()
    case 'sync':
      return link ? syncStory(link) : repos()
    case 'stories': {
      const all = [...new Map(state.lines.map((l) => [sid(l), l])).values()]
      popup(
        L('切换故事'),
        all
          .map(
            (l) =>
              '<div class="pair">' +
              row(
                'selectStory',
                l.name,
                state.links.some((k) => k.id === sid(l))
                  ? L('共享 ·') + ' ' + state.links.find((k) => k.id === sid(l)).repo
                  : L('本机故事'),
                l.id,
              ) +
              ib('storyMenu', 'dots', L('故事操作'), l.id) +
              '</div>',
          )
          .join('') +
          row('createStory', L('新增本机故事'), '', '', 'add') +
          row('repos', L('关联仓库'), '', '', 'link'),
        null,
        null,
        { selectStory: (v) => changeLine(v), createStory: () => namesForm('newStory', L('新增故事')) },
      )
      break
    }
    case 'select':
      return changeLine(v)
    case 'branch':
      return changeLine(...JSON.parse(v))
    case 'newLine':
      return namesForm('newLine', L('新增主线'))
    case 'fork':
      return namesForm('fork', L('新建支线'))
    case 'language':
      return languagePanel()
    case 'theme':
      return run('theme')
    case 'view':
      mode = v
      render()
      break
    case 'prev':
    case 'next':
      return stepDate(a === 'next' ? 1 : -1)
    case 'now':
      month = new Date()
      heatYear = month.getFullYear()
      focusDate = null
      draw()
      break
    case 'date': {
      const [day, h] = v.split('/')
      return editor(-1, 0, day, h === undefined ? 1439 : Number(h) * 60)
    }
    case 'focus':
      focusDate = focusDate === v ? null : v
      draw()
      break
    case 'edit':
      return editor(+v)
    case 'add':
      return editor(-1, +v)
    case 'done':
      return move(+v, items[v].t.status === 2 ? 0 : 2)
  }
}
function move(i, status) {
  const { t, b } = items[i]
  return run('edit', { line: current.id, branch: b.id, task: t.id, patch: { status } })
}
let locked = false
async function act(fn) {
  if (locked || busy) return
  locked = true
  try {
    await fn()
  } catch (e) {
    toast(L(e.message))
  } finally {
    locked = false
  }
}
panel.oncancel = (e) => {
  e.preventDefault()
  if (!busy && !locked) closePanel()
}
panel.onsubmit = (e) => {
  e.preventDefault()
  const form = new FormData(e.target)
  if (submitAction) act(() => submitAction(form))
}
async function activate(a, v) {
  const task = ['edit', 'done'].includes(a) ? items[v] : null
  if (inspector?.readonly && a !== 'sidebar') {
    closeInspector()
    if (a === 'details' || a === 'hideDetails') return draw()
  }
  if (inspector && a === 'sidebar') return dispatch(a, v)
  if (inspector && !panel.open) {
    if (a === 'details') a = 'hideDetails'
    if (['tag', 'untag', 'choose'].includes(a)) return inspector.handlers[a](v)
    const action = Object.hasOwn(inspector.handlers, a) ? inspector.handlers[a] : null
    const before = inspector
    await flushInspector()
    if (inspector && inspector !== before && a === 'remove') return
    closeInspector()
    draw()
    if (typeof action === 'function') return action(v)
    if (task) {
      v = items.findIndex((x) => x.b.id === task.b.id && x.t.id === task.t.id)
      if (v < 0) return
    }
  }
  return dispatch(a, v)
}
document.onclick = (e) => {
  const el = e.target.closest('[data-a]')
  if (el) act(() => activate(el.dataset.a, el.dataset.v))
}
document.onkeydown = (e) => {
  if (panel.open || busy || locked || e.isComposing) return
  if (e.target.matches('nav button') && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault()
    const next = e.key === 'ArrowLeft' ? e.target.previousElementSibling : e.target.nextElementSibling
    if (next)
      act(async () => {
        await activate(next.dataset.a, next.dataset.v)
        shell.querySelector('[data-a="' + next.dataset.a + '"][data-v="' + next.dataset.v + '"]')?.focus()
      })
    return
  }
  if (e.key === 'Escape' && inspector) act(() => activate('hideDetails'))
  if (e.ctrlKey && e.key.toLowerCase() === 'n') {
    e.preventDefault()
    act(() => activate('add', '0'))
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    $('#search')?.focus()
  }
  if (e.key === 'Enter' && e.target.matches('article')) act(() => activate('edit', e.target.dataset.v))
}
shell.oninput = (e) => {
  if (e.target.id === 'search') {
    query = e.target.value
    draw()
  }
}
shell.onchange = (e) => {
  if (e.target.id === 'priority') {
    filter = e.target.value
    draw()
  }
}
shell.ondragstart = (e) => {
  const el = e.target.closest('[draggable=true]')
  if (!el || busy || locked || inspector?.dirty || inspector?.pending) return e.preventDefault()
  drag = el.matches('.coltitle')
    ? { column: +el.closest('.column').dataset.column }
    : { item: items[el.dataset.v] }
  e.dataTransfer.setData('text/plain', 'Daypick')
  e.dataTransfer.effectAllowed = 'move'
}
function clearDrag() {
  if (drag?.frame) cancelAnimationFrame(drag.frame)
  drag = null
  document.querySelectorAll('.over,.before').forEach((el) => el.classList.remove('over', 'before'))
}
function scrollDrag() {
  if (!drag) return
  function speed(pos, min, max) {
    return pos < min + 40
      ? -Math.ceil((min + 40 - pos) / 3)
      : pos > max - 40
        ? Math.ceil((pos - max + 40) / 3)
        : 0
  }
  const board = $('.board'),
    list = drag.target?.querySelector('.cards') || $('.calendar')
  if (board) {
    const r = board.getBoundingClientRect()
    board.scrollLeft += speed(drag.x, r.left, r.right)
  }
  if (list && drag.item) {
    const r = list.getBoundingClientRect()
    list.scrollTop += speed(drag.y, r.top, r.bottom)
  }
  drag.frame = requestAnimationFrame(scrollDrag)
}
shell.ondragend = clearDrag
shell.ondragover = (e) => {
  const col = e.target.closest('.column,.date')
  if (!drag || !col) return
  e.preventDefault()
  Object.assign(drag, { x: e.clientX, y: e.clientY, target: col })
  if (!drag.frame && window.requestAnimationFrame) scrollDrag()
  document.querySelectorAll('.over,.before').forEach((el) => el.classList.remove('over', 'before'))
  col.classList.add('over')
  if (drag.item) {
    const next = [...col.querySelectorAll('article')].find(
      (el) =>
        items[el.dataset.v] !== drag.item && e.clientY < el.getBoundingClientRect().top + el.offsetHeight / 2,
    )
    next?.classList.add('before')
    drag.before = next ? items[next.dataset.v].t.id : null
  }
}
shell.ondrop = (e) => {
  e.preventDefault()
  const col = e.target.closest('.column,.date'),
    x = drag
  clearDrag()
  if (!x || !col) return
  const line = current.id
  if (x.column !== undefined)
    return act(() => run('column', { line, id: x.column, target: +col.dataset.column }))
  const { t, b } = x.item
  const params = { line, branch: b.id, task: t.id }
  closeInspector()
  if (col.dataset.day) {
    const patch = { day: col.dataset.day }
    if (col.dataset.hour != null) patch.due = Number(col.dataset.hour) * 60 + (t.due % 60)
    act(() => run('edit', { ...params, patch }))
  } else
    act(() =>
      run('place', { ...params, status: +col.dataset.column, before: x.before, overview: branch === 'main' }),
    )
}
window.daypick.beforeClose?.(async () => {
  if (busy || locked) {
    toast(L('正在处理操作，请稍后再关闭。'))
    return false
  }
  try {
    await flushInspector()
    return !inspector?.dirty
  } catch (e) {
    toast(L(e.message))
    return false
  }
})
run('state')
  .then(async () => {
    await checkIncoming()
    const poll = async () => {
      await checkIncoming()
      setTimeout(poll, 60000)
    }
    setTimeout(poll, 60000)
  })
  .catch((e) => toast(L(e.message)))
