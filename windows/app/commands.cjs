'use strict'
const { randomUUID: uuid } = require('node:crypto')
const { check, event, edit, same, text, colors } = require('./model.cjs')
const { defaults, icons, columns, own, catalog, tagID } = require('./planner.js')

function active(line) {
  check(line && !line.lineArchivedAt, '主线不存在或已归档，只可查看。')
  return line
}
function include(source, target, statuses) {
  const existing = columns(target)
  const missing = columns(source).filter((c) => statuses.has(c.id) && !existing.some((d) => c.id === d.id))
  if (missing.length) target.columns = [...(target.columns || defaults), ...structuredClone(missing)]
}
function column(l, p) {
  active(l)
  const now = Date.now()
  if (p.target != null) {
    const ids = columns(l).map((c) => c.id)
    const from = ids.indexOf(p.id),
      to = ids.indexOf(p.target)
    check(from >= 0 && to >= 0, '列表已变化，请重新拖动。')
    ids.splice(to, 0, ...ids.splice(from, 1))
    l.columnOrder = ids
    l.columnOrderChangedAt = now
    return
  }
  const lists = (l.columns ??= structuredClone(defaults))
  const name = p.name.trim()
  check(text(name) && !/[\r\n]/.test(name) && Object.hasOwn(icons, p.icon), '请检查列表名称和图标。')
  check(!lists.some((c) => c.id !== p.id && c.name.toLowerCase() === name.toLowerCase()), '列表名称已存在。')
  let c = lists.find((c) => c.id === p.id)
  if (p.id == null) {
    let id
    do {
      id = parseInt(uuid().replaceAll('-', '').slice(0, 12), 16) * 5 + 3 + ((lists.length - 3) % 5)
    } while (lists.some((x) => x.id === id))
    c = { id }
    lists.push(c)
  }
  check(c)
  if (c.name !== name) Object.assign(c, { name, nameChangedAt: now })
  if (c.icon !== p.icon) Object.assign(c, { icon: p.icon, iconChangedAt: now })
}
function tag(lines, p, user) {
  const { translate } = require('./i18n.js')
  const { root, entries } = catalog(lines, (name) => translate(p.language || 'zh-Hans', name))
  const entry = entries.get(p.id),
    replacement = p.tag
  check(entry && entry.uses.length === p.count, '标签或关联任务已变化，请重新选择。')
  if (replacement) {
    check(
      text(replacement.name) &&
        replacement.name === replacement.name.trim() &&
        colors.includes(replacement.color),
    )
    check(tagID(replacement) === p.id || !entries.has(tagID(replacement)), '标签名称已存在。')
  } else check(p.confirm === true)
  for (const key of entry.keys)
    (root.tagPresets ??= {})[key] = { ...(replacement ? { tag: replacement } : {}), tagChangedAt: Date.now() }
  for (const { l, b, t } of entry.uses) {
    const tags = t.tags.flatMap((a) =>
      tagID(a) === p.id ? (replacement ? [{ ...a, ...replacement }] : []) : [a],
    )
    edit(l, b, t, { tags: tags.length ? tags : null }, user)
  }
}
function pin(l) {
  ;[...l.branches, ...l.history].forEach((b, i) => {
    if (i) b.colorSlot ??= i
  })
}
function changes(l, b) {
  const [base, local, main] = [b.base, b.tasks, l.branches[0].tasks].map(
    (a) => new Map(a.map((t) => [t.id, t])),
  )
  return [...new Set([...base.keys(), ...local.keys()])].flatMap((id) => {
    const before = base.get(id),
      after = local.get(id),
      target = main.get(id)
    if (same(before, after) || same(after, target)) return []
    return [
      {
        id,
        after,
        target,
        title: (after || before).title,
        kind: !after ? '删除' : before ? '修改' : '新增',
        conflict: !same(before, target),
      },
    ]
  })
}
function stamp(b, id, values) {
  b.taskEdits = { ...b.taskEdits, [id]: values }
}
function integrate(l, b, p, user) {
  const main = l.branches[0]
  let count = 0
  for (const { id, after, target, conflict } of changes(l, b)) {
    if (conflict) {
      const choice = p.choices?.find((c) => c.id === id)?.choice
      if (choice === 'main') continue
      check(choice === 'branch', '请选择冲突版本。')
    }
    if (target) main.tasks.splice(main.tasks.indexOf(target), 1)
    if (after) main.tasks.push(after)
    stamp(main, id, after ? { added: Date.now() } : { removed: Date.now() })
    count++
  }
  Object.assign(event(l, main, 'merge', null, user), {
    title: '合并「' + b.name + '」到空间任务',
    source: b.id,
    count,
  })
  return count
}
function branch(l, b, lines, p, user) {
  active(l)
  check(b && b.id !== 'main', '请选择有效支线。')
  if (p.action === 'rename') {
    const name = p.name.trim()
    check(
      text(name) && !l.branches.slice(1).some((v) => v !== b && v.name === name),
      '请使用不同的支线名称。',
    )
    if (b.name !== name) Object.assign(b, { name, nameChangedAt: Date.now() })
    return
  }
  pin(l)
  if (p.action === 'move') {
    const to = active(lines.find((a) => a.id === p.target))
    check(to !== l && !to.branches.some((a) => a.name === b.name), '目标主线已有同名支线。')
    const events = l.events.filter((e) => e.branch === b.id)
    include(
      l,
      to,
      new Set([...b.tasks, ...b.base, ...events.map((e) => e.task).filter(Boolean)].map((t) => t.status)),
    )
    pin(to)
    delete b.parentTaskId
    to.branches.push(b)
    to.events.push(...events)
    l.events = l.events.filter((e) => e.branch !== b.id)
  } else {
    check(p.confirm === true)
    const entry = { id: b.id, name: b.name, colorSlot: b.colorSlot, count: b.tasks.length }
    if (p.action === 'merge') entry.count = integrate(l, b, p, user)
    else {
      const completed = p.action === 'completed'
      check(completed || p.action === 'deleted')
      const open = b.tasks.filter((t) => t.status !== 2)
      if (open.length)
        check(p.all === true || (!completed && p.all === false), '请先确认如何处理未完成任务。')
      if (p.all) {
        let rank = Math.max(-1, ...b.tasks.filter((t) => t.status === 2).map((t) => t.rank))
        for (const t of open) {
          t.status = 2
          t.rank = ++rank
          event(l, b, '移至' + columns(l).find((c) => c.id === 2).name, t, user)
        }
      }
      entry.state = p.action
      if (completed) entry.tasks = b.tasks
      event(l, b, p.action, null, user).title = (completed ? '完成' : '删除') + '分支「' + b.name + '」'
    }
    l.history.unshift(entry)
  }
  l.branches.splice(l.branches.indexOf(b), 1)
}
function transfer(l, b, t, lines, p, user) {
  const to = active(lines.find((a) => a.id === p.line))
  const dest = to.branches.find((a) => a.id === p.branch)
  check(dest, '所选支线已不存在。')
  if (dest === b) return
  const matches = (x) => x.id === t.id
  check(
    !dest.base?.some(matches) &&
      !to.branches.some((a) => a !== b && own(a).some(matches)) &&
      !dest.tasks.some(matches),
    '目标线上已有此任务或其历史副本。',
  )
  b.tasks.splice(b.tasks.indexOf(t), 1)
  const now = Date.now()
  stamp(b, t.id, { removed: now })
  event(l, b, '移出', t, user)
  if (l !== to) {
    if (!columns(to).some((c) => c.id === t.status)) {
      const name = columns(l)
        .find((c) => c.id === t.status)
        .name.toLowerCase()
      const match = columns(to).find((c) => c.id >= 3 && c.name.toLowerCase() === name)
      if (match) t.status = match.id
      else include(l, to, new Set([t.status]))
    }
    t.rank =
      Math.min(
        0,
        ...to.branches
          .flatMap(own)
          .filter((x) => x.status === t.status)
          .map((x) => x.rank),
      ) - 1
  }
  dest.tasks.unshift(t)
  stamp(dest, t.id, { added: now })
  event(to, dest, '移入', t, user)
}
function place(l, b, t, p, user) {
  const scope = p.overview ? l.branches : [b]
  const items = scope
    .flatMap((a) =>
      own(a)
        .filter((x) => x !== t && x.status === p.status)
        .map((x) => ({ a, x })),
    )
    .sort((u, v) => u.x.rank - v.x.rank)
  const i = p.before == null ? items.length : items.findIndex((v) => v.x.id === p.before)
  check(i >= 0, '任务已变化，请重新拖动。')
  const left = items[i - 1]?.x.rank,
    right = items[i]?.x.rank
  let rank = left == null ? (right ?? 1) - 1 : right == null ? left + 1 : (left + right) / 2
  if (rank <= left || rank >= right) {
    items.forEach(({ a, x }, index) => {
      x.rank = index * 2
      stamp(a, x.id, { ...a.taskEdits?.[x.id], position: Date.now() })
    })
    rank = i * 2 - 1
  }
  edit(l, b, t, { status: p.status, rank }, user)
}
module.exports = { active, column, tag, branch, changes, transfer, place, pin, include }
