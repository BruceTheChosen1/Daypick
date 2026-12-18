'use strict'
const { randomUUID: uuid } = require('node:crypto')
const { isDeepStrictEqual: same } = require('node:util')
const { icons, own } = require('./planner.js')
const colors = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']
const fields = {
  title: ['title'],
  notes: ['notes'],
  priority: ['priority'],
  tags: ['tags'],
  assignee: ['assignee', 'additionalAssignees'],
  deadline: ['day', 'due'],
  position: ['status', 'rank'],
}
function check(ok, msg = '故事数据不完整或格式不兼容，已停止操作。') {
  if (!ok) throw Error(msg)
}
const text = (s) => typeof s === 'string' && !!s.trim()
const storyID = (line) => line.spaceId ?? line.id
const unique = (a) => Array.isArray(a) && a.every(text) && new Set(a).size === a.length
const member = (m) =>
  Number.isSafeInteger(m?.id) && m.id > 0 && text(m.login) && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(m.login)
const tagsOK = (a) =>
  Array.isArray(a) &&
  a.every((t) => text(t.name) && colors.includes(t.color)) &&
  unique(a.map((t) => t.name.trim().toLowerCase()))
function day(offset = 0) {
  const d = new Date()
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + offset)).toISOString().slice(0, 10)
}
function validate(lines) {
  check(Array.isArray(lines) && lines.length && unique(lines.map((l) => l.id)))
  const stories = new Map(),
    titles = new Set(),
    ids = new Set(lines.map(storyID))
  for (const l of lines) {
    const id = storyID(l)
    check(text(id) && text(l.name) && (!stories.has(id) || stories.get(id) === l.name))
    stories.set(id, l.name)
    check(!ids.has(l.id) || id === l.id, '主线与其他故事编号冲突。')
    const title = JSON.stringify([id, l.lineName ?? '默认主线'])
    check((l.lineName === undefined || text(l.lineName)) && !titles.has(title), '主线名称无效或重复。')
    titles.add(title)
    if (l.columns !== undefined)
      check(
        Array.isArray(l.columns) &&
          l.columns.every(
            (c, i) =>
              Number.isSafeInteger(c.id) &&
              c.id >= 0 &&
              (i >= 3 || c.id === i) &&
              text(c.name) &&
              c.name === c.name.trim() &&
              !/[\r\n]/.test(c.name) &&
              Object.hasOwn(icons, c.icon),
          ),
      )
    if (l.columnOrder !== undefined)
      check(Array.isArray(l.columnOrder) && l.columnOrder.every(Number.isSafeInteger))
    const statuses = new Set(l.columns?.map((c) => c.id) ?? [0, 1, 2])
    check([0, 1, 2].every((s) => statuses.has(s)) && (!l.columns || statuses.size === l.columns.length))
    if (l.columns) check(unique(l.columns.map((c) => c.name.toLowerCase())), '列表名称已存在。')
    const positive = (n) => Number.isSafeInteger(n) && n > 0
    if (l.columnOrder !== undefined || l.columnOrderChangedAt !== undefined)
      check(
        positive(l.columnOrderChangedAt) &&
          [0, 1, 2].every((i) => l.columnOrder?.includes(i)) &&
          new Set(l.columnOrder).size === l.columnOrder.length &&
          l.columnOrder.every((i) => statuses.has(i)),
      )
    if (l.lineArchivedAt !== undefined)
      check(
        positive(l.lineArchivedAt) &&
          l.branches.length === 1 &&
          l.branches[0].tasks.every((t) => t.status === 2),
        '归档主线包含未完成任务或活动支线。',
      )
    if (l.tagPresets !== undefined)
      for (const preset of Object.values(l.tagPresets))
        check(positive(preset.tagChangedAt) && (preset.tag === undefined || tagsOK([preset.tag])))
    function task(t) {
      check(
        text(t.id) &&
          text(t.title) &&
          typeof t.notes === 'string' &&
          Number.isFinite(t.rank) &&
          statuses.has(t.status) &&
          [0, 1, 2].includes(t.priority) &&
          Number.isInteger(t.due) &&
          t.due >= 0 &&
          t.due < 1440,
      )
      check(
        typeof t.day === 'string' &&
          (t.createdAt === undefined || (Number.isSafeInteger(t.createdAt) && t.createdAt > 0)),
      )
      if (t.day !== '')
        check(/^\d{4}-\d{2}-\d{2}$/.test(t.day) && new Date(t.day).toISOString().startsWith(t.day))
      if (t.tags) check(tagsOK(t.tags))
      if (t.assignee || t.additionalAssignees) {
        const people = [t.assignee, ...(t.additionalAssignees || [])]
        check(people.every(member) && new Set(people.map((m) => m.id)).size === people.length)
      }
    }
    check(l.branches[0]?.id === 'main' && Array.isArray(l.history) && Array.isArray(l.events))
    const all = [...l.branches, ...l.history]
    check(
      unique(all.map((b) => b.id)) &&
        all.every(
          (b) =>
            text(b.name) &&
            (b.colorSlot === undefined || (Number.isSafeInteger(b.colorSlot) && b.colorSlot > 0)),
        ) &&
        unique(l.events.map((e) => e.id)),
    )
    for (const b of l.branches)
      for (const a of b.id === 'main' ? [b.tasks] : [b.tasks, b.base]) {
        check(Array.isArray(a) && unique(a.map((t) => t.id)))
        a.forEach(task)
      }
    const closed = new Map()
    for (const a of l.history) {
      if (a.state == null) continue
      check(['completed', 'deleted'].includes(a.state))
      closed.set(a.id, a.state)
      if (a.state === 'completed') {
        check(unique(a.tasks.map((t) => t.id)) && a.tasks.every((t) => t.status === 2))
        a.tasks.forEach(task)
      }
    }
    const branches = new Set(all.map((b) => b.id)),
      seen = new Set()
    for (const e of l.events) {
      check(text(e.title) && text(e.kind) && branches.has(e.branch))
      if (['root', 'fork'].includes(e.kind)) {
        check(!seen.has(e.branch) && (e.kind === 'root' ? e.branch === 'main' : seen.has('main')))
        seen.add(e.branch)
      } else if (e.kind === 'merge') check(e.branch === 'main' && seen.has(e.source))
      else if (['completed', 'deleted'].includes(e.kind)) {
        check(closed.get(e.branch) === e.kind && e.task == null && e.source == null)
        closed.delete(e.branch)
      } else task(e.task)
      check(seen.has(e.branch))
    }
    check(seen.size === branches.size && !closed.size)
  }
  return lines
}
function line(name, spaceId, lineName) {
  check(text(name))
  const l = {
    id: uuid(),
    name,
    branches: [{ id: 'main', name: '任务', tasks: [] }],
    history: [],
    events: [{ id: uuid(), kind: 'root', branch: 'main', title: '创建故事「' + name + '」' }],
  }
  if (spaceId) {
    check(text(lineName))
    Object.assign(l, { spaceId, lineName })
  }
  return l
}
function event(l, b, kind, t, user) {
  const e = { id: uuid(), branch: b.id, kind, title: t ? t.title : '创建支线「' + b.name + '」' }
  if (t) e.task = structuredClone(t)
  if (user) e.author = { github: { id: user.id, login: user.login } }
  l.events.push(e)
  return e
}
function fork(l, name, user, parentTaskId) {
  check(text(name) && !l.branches.some((b) => b.name === name), '请使用不同的支线名称。')
  const b = {
    id: uuid(),
    name,
    base: [],
    tasks: [],
    parallel: true,
    colorSlot: l.branches.length + l.history.length,
  }
  if (parentTaskId) {
    check(l.branches[0].tasks.some((t) => t.id === parentTaskId))
    b.parentTaskId = parentTaskId
    delete b.parallel
    b.base = structuredClone(l.branches[0].tasks)
    b.tasks = structuredClone(b.base)
  }
  l.branches.push(b)
  event(l, b, 'fork', null, user)
  return b
}
function edit(l, b, old, patch, user) {
  const now = Date.now(),
    t = old
      ? structuredClone(old)
      : {
          id: uuid(),
          title: '',
          notes: '',
          day: '',
          due: 1439,
          priority: 1,
          status: 0,
          rank: 0,
          createdAt: now,
        }
  if (old)
    check(b.tasks.includes(old) && !b.base?.some((x) => x.id === old.id), '继承的任务请在所属主线修改。')
  for (const k of Object.values(fields).flat())
    if (Object.hasOwn(patch, k)) {
      if (patch[k] === null && ['tags', 'assignee', 'additionalAssignees'].includes(k)) delete t[k]
      else t[k] = patch[k]
    }
  check(text(t.title), '请填写任务标题。')
  check(old || t.day, '请选择截止日期。')
  if (!old || (old.status !== t.status && patch.rank === undefined))
    t.rank =
      Math.min(
        0,
        ...l.branches
          .flatMap(own)
          .filter((x) => x.status === t.status)
          .map((x) => x.rank),
      ) - 1
  if (same(old, t)) return old
  const clocks = (b.taskEdits ??= {})
  const changed = old ? { ...(Object.hasOwn(clocks, t.id) ? clocks[t.id] : {}) } : { added: now }
  if (old)
    for (const [k, keys] of Object.entries(fields))
      if (keys.some((f) => !same(old[f], t[f]))) changed[k] = now
  b.taskEdits = { ...clocks, [t.id]: changed }
  if (old) b.tasks[b.tasks.indexOf(old)] = t
  else b.tasks.unshift(t)
  event(
    l,
    b,
    !old
      ? '新增'
      : t.status !== old.status
        ? '移至' +
          (l.columns?.find((c) => c.id === t.status)?.name ?? ['待处理', '进行中', '已完成'][t.status])
        : t.rank !== old.rank
          ? '调整顺序'
          : '编辑',
    t,
    user,
  )
  return t
}
function seed(L = (s) => s) {
  const l = line(L('快速上手')),
    b = fork(l, L('跨设备协作'))
  const examples = [
    [
      '在 Mac 和 Windows 上接力工作',
      0,
      0,
      0,
      '协作',
      'orange',
      '两台电脑登录 GitHub，连接同一个仓库，输入相同的工作区加密口令。',
    ],
    ['给今天的任务加上标签', 0, 1, 1, '练习', 'blue', '打开任务详情，可以同时添加多个彩色标签。'],
    ['拖动卡片到另一列', 1, 0, 1, '看板', 'teal', '拖到已完成，或者点卡片上的圆圈。'],
    ['打开 Daypick', 2, 0, 2, '入门', 'green', '选择左边的支线，只查看这条支线上的任务。'],
    [
      '从 GitHub 加入团队故事',
      0,
      2,
      1,
      '协作',
      'purple',
      '通过右上角登录，查看仓库邀请。点击关联仓库后选择要加入的故事。',
    ],
  ]
  examples.forEach(([title, status, offset, priority, name, color, notes], i) =>
    edit(l, i === 4 ? b : l.branches[0], null, {
      title: L(title),
      notes: L(notes),
      priority,
      status,
      day: day(offset),
      due: [1080, 960, 1020, 540, 720][i],
      tags: [{ name: L(name), color }],
    }),
  )
  return { lines: [l], links: [], repos: [], account: null, theme: 'light', selected: l.id }
}

// Resolve each field group with its encrypted edit clock, keeping compound values atomic.
function merge(base, local, remote) {
  const conflict = () => {
    throw Error('两端有不兼容的修改，已保留两份数据。请导出备份后核对冲突。')
  }
  const newer = (a, b) => {
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a <= 0 || b <= 0) conflict()
    return a > b
  }
  function records(b) {
    const map = new Map(Object.entries(b.taskEdits || {}).map(([id, clock]) => [id, { clock }]))
    for (const task of b.tasks) map.set(task.id, { task, clock: map.get(task.id)?.clock || {} })
    return map
  }
  function resolve(old, left, right) {
    if (same(left, right) || same(old, left)) return right
    if (same(old, right)) return left
    if (!old?.task) {
      if (left?.task && right?.task && !same(left.task, right.task)) conflict()
      return right?.task ? right : left
    }
    const { task: b, clock: prior } = old
    if (!left?.task || !right?.task) {
      if (!left?.task && !right?.task)
        return (left?.clock.removed || 0) > (right?.clock.removed || 0) ? left : right
      const live = left?.task ? left : right
      const gone = left?.task ? right : left
      const latest = Math.max(
        0,
        ...Object.keys(fields).map((k) => (live.clock[k] !== prior[k] ? live.clock[k] || 0 : 0)),
      )
      return newer(left?.task ? latest : gone?.clock.removed, left?.task ? gone?.clock.removed : latest)
        ? left
        : right
    }
    const task = { ...right.task },
      clock = { ...right.clock }
    const covered = new Set(Object.values(fields).flat())
    for (const [k, keys] of Object.entries(fields)) {
      const differs = (x, y) => keys.some((f) => !same(x[f], y[f]))
      const a = left.clock[k] !== prior[k] ? left.clock[k] : 0
      const c = right.clock[k] !== prior[k] ? right.clock[k] : 0
      if (!a && !differs(left.task, b)) continue
      if (c || differs(right.task, b)) {
        if (differs(left.task, right.task) ? !newer(a, c) : !(a > c)) continue
      }
      for (const key of keys) {
        if (Object.hasOwn(left.task, key)) task[key] = left.task[key]
        else delete task[key]
      }
      if (a) clock[k] = a
    }
    for (const k of new Set([...Object.keys(left.task), ...Object.keys(b)])) {
      if (covered.has(k) || same(left.task[k], b[k])) continue
      if (!same(right.task[k], b[k]) && !same(left.task[k], right.task[k])) conflict()
      if (Object.hasOwn(left.task, k))
        Object.defineProperty(task, k, {
          value: left.task[k],
          enumerable: true,
          configurable: true,
          writable: true,
        })
      else delete task[k]
    }
    return { task, clock }
  }
  // A transfer and a concurrent edit describe one task. Reconcile before merging its two branches.
  const previous = new Set(base.flatMap((l) => l.events.map((e) => e.id)))
  const moved = new Set(
    [...local, ...remote].flatMap((l) =>
      l.events.filter((e) => e.kind === '移入' && !previous.has(e.id)).map((e) => e.task.id),
    ),
  )
  if (moved.size) {
    local = structuredClone(local)
    remote = structuredClone(remote)
    function owners(lines) {
      const map = new Map()
      for (const l of lines)
        for (const b of l.branches)
          for (const task of own(b)) {
            if (!moved.has(task.id)) continue
            const key = JSON.stringify([storyID(l), task.id])
            if (map.has(key)) conflict()
            map.set(key, {
              owner: JSON.stringify([l.id, b.id]),
              b,
              task,
              clock: b.taskEdits?.[task.id] || {},
            })
          }
      return map
    }
    const a = owners(local),
      c = owners(remote)
    for (const [key, old] of owners(base)) {
      const left = a.get(key),
        right = c.get(key)
      if (!left || !right) {
        if ((left || right) && (left || right).owner !== old.owner) conflict()
        continue
      }
      if (left.owner === old.owner && right.owner === old.owner) continue
      if (left.owner !== old.owner && right.owner !== old.owner && left.owner !== right.owner) conflict()
      const result = resolve(old, left, right)
      for (const side of [left, right]) {
        const record = side.owner === old.owner ? old : result
        side.b.tasks[side.b.tasks.indexOf(side.task)] = record.task
        const clock = { ...record.clock }
        if (record === result && side.clock.added) clock.added = side.clock.added
        if (Object.keys(clock).length) side.b.taskEdits = { ...side.b.taskEdits, [side.task.id]: clock }
        else if (side.b.taskEdits) delete side.b.taskEdits[side.task.id]
      }
    }
  }
  function combine(b, l, r, key = 'lines') {
    if (key === 'linesRow' && b && l && r) {
      const closed = [l, r].map((x) => x.lineArchivedAt !== b.lineArchivedAt)
      if (closed[0] !== closed[1]) {
        const opposite = closed[0] ? r : l
        if (
          ['lineName', 'branches', 'history', 'events', 'columns', 'columnOrder'].some(
            (k) => !same(opposite[k], b[k]),
          )
        )
          conflict()
      }
    }
    if (same(l, b) || same(l, r)) return r
    if (same(r, b)) return l
    if (b === undefined && key === 'columns') b = require('./planner.js').defaults
    if (b == null || l == null || r == null) {
      if (b === undefined && [l, r].every((v) => v && typeof v === 'object' && !Array.isArray(v))) b = {}
      else return conflict()
    }
    if (Array.isArray(b)) {
      if (!['lines', 'branches', 'history', 'events', 'columns'].includes(key)) conflict()
      const maps = [b, l, r].map((a) => new Map(a.map((x) => [x.id, x])))
      return [...new Set([...maps[2].keys(), ...maps[1].keys()])]
        .map((id) => {
          const [old, left, right] = maps.map((m) => m.get(id))
          if (!old && left && right && !same(left, right)) conflict()
          return combine(old, left, right, key + 'Row')
        })
        .filter(Boolean)
    }
    if ([b, l, r].some((v) => typeof v !== 'object')) conflict()
    const ignore = new Set()
    const result = []
    if (key === 'linesRow') {
      ignore.add('lineArchivedAt')
      if (l.lineArchivedAt || r.lineArchivedAt)
        result.push(['lineArchivedAt', Math.max(l.lineArchivedAt || 0, r.lineArchivedAt || 0)])
      if (l.tagPresets || r.tagPresets) {
        ignore.add('tagPresets')
        const presets = []
        for (const id of new Set([...Object.keys(r.tagPresets || {}), ...Object.keys(l.tagPresets || {})])) {
          const [old, left, right] = [b, l, r].map((v) =>
            Object.hasOwn(v.tagPresets || {}, id) ? v.tagPresets[id] : undefined,
          )
          if (same(old, left) || same(left, right)) presets.push([id, right])
          else if (same(old, right)) presets.push([id, left])
          else presets.push([id, newer(left?.tagChangedAt, right?.tagChangedAt) ? left : right])
        }
        result.push(['tagPresets', Object.fromEntries(presets.filter(([, v]) => v !== undefined))])
      }
    }
    if (key === 'branchesRow') {
      ignore.add('tasks')
      ignore.add('taskEdits')
      const maps = [b, l, r].map(records),
        tasks = [],
        edits = []
      const original = new Set(b.tasks.map((t) => t.id))
      const ids = new Set(
        [...r.tasks, ...l.tasks]
          .map((t) => t.id)
          .filter((id) => !original.has(id))
          .concat([...original], [...maps[2].keys()], [...maps[1].keys()]),
      )
      for (const id of ids) {
        const record = resolve(...maps.map((m) => m.get(id)))
        if (record?.task) tasks.push(record.task)
        if (record && Object.keys(record.clock).length) edits.push([id, record.clock])
      }
      result.push(['tasks', tasks])
      if (edits.length) result.push(['taskEdits', Object.fromEntries(edits)])
    }
    const timed = {
      linesRow: ['lineName', 'columnOrder', 'name'],
      branchesRow: ['name'],
      columnsRow: ['name', 'icon'],
    }
    for (const field of timed[key] || []) {
      const clock = field + 'ChangedAt'
      if (same(l[field], b[field]) && same(l[clock], b[clock])) continue
      if (same(r[field], b[field]) && same(r[clock], b[clock])) continue
      const pick = same(l[field], r[field])
        ? l[clock] > r[clock]
          ? l
          : r
        : newer(l[clock], r[clock])
          ? l
          : r
      result.push([field, pick[field]], [clock, pick[clock]])
      ignore.add(field)
      ignore.add(clock)
    }
    for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) {
      if (ignore.has(k)) continue
      result.push([
        k,
        combine(
          ...[b, l, r].map((v) => (Object.hasOwn(v, k) ? v[k] : undefined)),
          ['linesRow', 'branchesRow'].includes(key) ? k : 'value',
        ),
      ])
    }
    return Object.fromEntries(result.filter(([, v]) => v !== undefined))
  }
  const result = structuredClone(combine(base, local, remote))
  const names = new Map(),
    ids = new Set()
  for (const line of result) {
    const story = storyID(line)
    if (!names.has(story)) {
      const [old, left, right] = [base, local, remote].map((lines) => lines.find((l) => storyID(l) === story))
      const changed = (v) => v && old && (v.name !== old.name || v.nameChangedAt !== old.nameChangedAt)
      const chosen =
        changed(left) && changed(right)
          ? newer(left.nameChangedAt, right.nameChangedAt)
            ? left
            : right
          : changed(left)
            ? left
            : right || left
      names.set(story, chosen)
    }
    const chosen = names.get(story)
    line.name = chosen.name
    if (chosen.nameChangedAt !== undefined) line.nameChangedAt = chosen.nameChangedAt
    if (!unique(line.branches.slice(1).map((b) => b.name))) conflict()
    for (const b of [...line.branches.slice(1), ...line.history]) {
      if (ids.has(b.id)) conflict()
      ids.add(b.id)
    }
  }
  return validate(result)
}
module.exports = {
  event,
  check,
  member,
  text,
  storyID,
  validate,
  day,
  line,
  fork,
  edit,
  seed,
  merge,
  colors,
  same,
}
