'use strict'
const lineTitle = (l) => l.lineName || L('默认主线')
const pathTitle = (l, b) => lineTitle(l) + (b.id === 'main' ? '' : ' / ' + b.name)
const colorOptions = (selected) =>
  colors
    .map((c, i) =>
      opt(
        c,
        [L('红色'), L('橙色'), L('黄色'), L('绿色'), L('青色'), L('蓝色'), L('紫色'), L('粉色')][i],
        selected,
      ),
    )
    .join('')
function treeHTML() {
  const entry = (l, b) => {
    const main = b.id === 'main'
    const id = JSON.stringify([l.id, b.id])
    return (
      '<div class="treeItem">' +
      btn(
        main ? 'select' : 'branch',
        '<i class="node c' +
          ((b.colorSlot ?? l.branches.indexOf(b)) % 5) +
          '"></i><span>' +
          esc(main ? lineTitle(l) : b.name) +
          '</span><small>' +
          (main ? l.branches.flatMap(own) : own(b)).length +
          '</small>',
        'treeRow ' + (main ? '' : 'child ') + (l === current && branch === b.id ? 'on' : ''),
        main ? l.id : id,
      ) +
      ib('lineMenu', 'dots', main ? L('主线操作') : L('支线操作'), id) +
      '</div>'
    )
  }
  const archives = lines.flatMap((l) => [
    ...(l.lineArchivedAt
      ? [
          row(
            'archive',
            lineTitle(l),
            L('已归档 ·') + ' ' + l.branches[0].tasks.length,
            JSON.stringify([l.id, 'main']),
            'archive',
          ),
        ]
      : []),
    ...l.history
      .filter((b) => b.state === 'completed')
      .map((b) =>
        row(
          'archive',
          b.name,
          lineTitle(l) + ' · ' + b.tasks.length,
          JSON.stringify([l.id, b.id]),
          'archive',
        ),
      ),
  ])
  return (
    lines
      .filter((l) => !l.lineArchivedAt)
      .map((l) => l.branches.map((b) => entry(l, b)).join(''))
      .join('') +
    (archives.length
      ? '<details><summary>' +
        L('已归档 ·') +
        ' ' +
        archives.length +
        '</summary>' +
        archives.join('') +
        '</details>'
      : '')
  )
}
function rename(type, title, name, params) {
  popup(title, field(L('名称'), 'name', name, 'text', 'maxlength="100" required'), L('保存'), async (f) => {
    await run(type, { ...params, name: f.get('name') })
    closePanel()
  })
}
function storyMenu(line) {
  const l = state.lines.find((a) => a.id === line)
  const linked = state.links.find((k) => k.id === sid(l))
  const repo = state.repos.find((r) => r.name === linked?.repo)
  const owner = state.user && repo?.repositoryOwner?.id === state.user.id
  popup(
    l.name,
    row('new', L('新建主线')) +
      (!linked || owner
        ? row('rename', L('编辑故事')) +
          row('delete', L('删除故事'), linked ? L('将从仓库和本机移除') : L('移除本机的全部主线和历史'))
        : '') +
      (linked ? row('leave', L('退出故事'), L('仅从本机移除 ·') + ' ' + linked.repo) : ''),
    null,
    null,
    {
      new: () => namesForm('newLine', L('新建主线'), null, line),
      rename: () => rename('renameStory', L('编辑故事'), l.name, { line }),
      leave: () =>
        confirmAction(L('退出故事'), L('从本机移除「{0}」？远端内容保留。', l.name), L('退出故事'), () =>
          run('leaveStory', { line, confirm: true }),
        ),
      delete: () =>
        confirmAction(
          L('删除故事'),
          (linked ? L('将影响 {0} 的全部协作者。', linked.repo) : '') +
            L('永久删除「{0}」的全部主线、任务和历史？', l.name),
          L('删除故事'),
          () => run('deleteStory', { line, confirm: true, repo: linked?.repo }, L('删除故事…')),
        ),
    },
  )
}
function lineMenu([line, id]) {
  const l = lines.find((a) => a.id === line)
  const b = l.branches.find((a) => a.id === id)
  if (id === 'main')
    return popup(
      lineTitle(l),
      row('forkHere', L('新建支线')) +
        row('rename', L('编辑主线')) +
        row('finish', L('完成主线'), L('归档后只可查看')),
      null,
      null,
      {
        forkHere: () => namesForm('fork', L('新建支线'), null, line),
        rename: () => rename('renameLine', L('编辑主线'), lineTitle(l), { line }),
        finish: () => {
          if (l.branches.length > 1 || b.tasks.some((t) => t.status !== 2))
            return toast(L('请先手动完成全部支线和任务。'))
          confirmAction(
            L('完成主线'),
            L('将「{0}」归档？归档后不可恢复。', lineTitle(l)),
            L('完成主线'),
            async () => {
              await run('archiveLine', { line, confirm: true })
              toast(L('主线已归档 · 不可恢复'))
            },
          )
        },
      },
    )
  const other = lines.filter((a) => !a.lineArchivedAt && a !== l)
  const params = { line, branch: id, selected: branch }
  const count = b.tasks.filter((t) => t.status !== 2).length
  const close = (action, all) => run('branch', { ...params, action, all, confirm: true })
  const finish = () =>
    confirmAction(
      L('完成支线'),
      L('归档「{0}」并保留只读快照？', b.name) + (count ? L('将同时完成 {0} 个未完成任务。', count) : ''),
      count ? L('全部完成并归档') : L('完成支线'),
      () => close('completed', true),
    )
  popup(
    b.name,
    row('rename', L('编辑支线')) +
      (other.length ? row('move', L('移动支线')) : '') +
      row('finish', L('完成支线')) +
      btn('delete', L('删除支线'), 'danger'),
    null,
    null,
    {
      rename: () => rename('branch', L('编辑支线'), b.name, { ...params, action: 'rename' }),
      move: () =>
        popup(
          L('移动支线'),
          select(L('目标主线'), 'target', other.map((l) => opt(l.id, lineTitle(l))).join('')),
          L('移动'),
          async (f) => {
            await run('branch', { ...params, action: 'move', target: f.get('target') })
            closePanel()
          },
        ),
      finish,
      delete: () =>
        popup(
          L('删除支线'),
          '<p>' +
            esc(L('确认删除「{0}」？此操作不可恢复。', b.name)) +
            '</p>' +
            (count
              ? select(
                  L('{0} 个未完成任务', count),
                  'all',
                  opt('no', L('直接删除')) + opt('yes', L('全部完成后删除')),
                )
              : ''),
          L('确认删除'),
          async (f) => {
            await close('deleted', f.get('all') === 'yes')
            closePanel()
          },
        ),
    },
  )
}
async function mergePanel() {
  const params = { line: current.id, branch }
  const { changes } = await run('branch', { ...params, action: 'preview' })
  const conflicts = changes.filter((c) => c.conflict)
  popup(
    L('合并到主线'),
    '<p>' +
      L('将应用 {0} 项变更并关闭当前支线。历史记录保留。', changes.length) +
      '</p>' +
      changes.map((c) => '<div>' + esc(L(c.kind) + ' · ' + c.title) + '</div>').join('') +
      conflicts
        .map((c, i) =>
          select(
            L('冲突 ·') + ' ' + esc(c.title),
            'choice' + i,
            opt('', L('请选择版本')) +
              opt('main', L('主线 ·') + ' ' + (c.target?.title || L('已删除'))) +
              opt('branch', L('支线 ·') + ' ' + (c.after?.title || L('已删除'))),
          ),
        )
        .join(''),
    L('确认合并'),
    async (f) => {
      const choices = conflicts.map((c, i) => ({ id: c.id, choice: f.get('choice' + i) }))
      await run('branch', { ...params, action: 'merge', confirm: true, choices })
      closePanel()
    },
  )
}
function columnPanel(value) {
  const c = cols.find((c) => String(c.id) === value)
  popup(
    c ? L('编辑列表') : L('添加列表'),
    field(L('名称'), 'name', c?.name || '', 'text', 'required maxlength="80"') +
      select(
        L('图标'),
        'icon',
        Object.entries(planner.icons)
          .map(([k, v]) => opt(k, L(v), c?.icon || 'list.bullet'))
          .join(''),
      ),
    c ? L('保存') : L('添加'),
    async (f) => {
      const fields = Object.fromEntries(f)
      if (c && c.name === fields.name) fields.name = planner.columns(current).find((a) => a.id === c.id).name
      await run('column', { line: current.id, id: c?.id, ...fields })
      closePanel()
    },
  )
}
function tagsPanel() {
  const { entries } = planner.catalog(lines, L)
  popup(
    L('管理标签'),
    [...entries]
      .map(([key, e]) =>
        btn(
          'manageTag',
          label(e.tag) + '<span class="space"></span>' + L('{0} 个任务', e.uses.length),
          'row',
          key,
        ),
      )
      .join('') || '<p>' + L('暂无标签') + '</p>',
    null,
    null,
    {
      manageTag: (id) => {
        const { tag, uses } = entries.get(id)
        const params = { line: current.id, id, count: uses.length, language }
        popup(
          L('编辑标签'),
          field(L('名称'), 'name', tag.name, 'text', 'required maxlength="36"') +
            select(L('颜色'), 'color', colorOptions(tag.color)) +
            '<p>' +
            L('将更新本故事中使用该标签的 {0} 个任务。', uses.length) +
            '</p>' +
            btn('delete', L('删除标签'), 'danger'),
          L('保存'),
          async (f) => {
            await run('tag', { ...params, tag: { name: f.get('name').trim(), color: f.get('color') } })
            closePanel()
          },
          {
            delete: () =>
              confirmAction(
                L('删除标签'),
                L('将从 {0} 个任务中移除「{1}」。任务及历史记录保留。', uses.length, tag.name),
                L('删除标签'),
                () => run('tag', { ...params, confirm: true }),
              ),
          },
        )
      },
    },
  )
}
function details(t, l) {
  const c = displayColumn(planner.columns(l).find((a) => a.id === t.status))
  return (
    '<h3>' +
    esc(t.title) +
    '</h3><p>' +
    esc(c?.name) +
    ' · ' +
    pri[t.priority] +
    ' · ' +
    (t.day ? esc(t.day) + ' ' + time(t.due) : L('无截止日期')) +
    '</p>' +
    '<p class="notes">' +
    esc(t.notes) +
    '</p><div class="labels">' +
    (t.tags || []).map(label).join('') +
    '</div><p>' +
    planner
      .people(t)
      .map((u) => esc(who(u)))
      .join('、') +
    '</p>'
  )
}
function archivePanel([line, id]) {
  const l = lines.find((a) => a.id === line)
  const b = id === 'main' ? l.branches[0] : l.history.find((a) => a.id === id)
  popup(
    pathTitle(l, b) + (' ' + L('· 只读')),
    btn('historyHere', L('变更历史'), 'soft') +
      (b.tasks.map((t, i) => row('snapshot', t.title, t.day || L('无截止日期'), i)).join('') ||
        '<p>' + L('没有任务') + '</p>'),
    null,
    null,
    {
      snapshot: (i) => snapshot(b.tasks[i], l, () => archivePanel([line, id])),
      historyHere: () => historyPanel(l, id),
    },
  )
}
function inspectSnapshot(t) {
  closeInspector()
  inspector = { readonly: true }
  const pane = $('#inspector')
  pane.innerHTML =
    '<form><h2>' +
    L('历史快照 · 只读') +
    '<span class="space"></span>' +
    ib('hideDetails', 'close', L('关闭详情')) +
    '</h2><section>' +
    details(t, current) +
    '</section></form>'
  pane.hidden = false
  document.body.classList.add('inspecting')
}
function snapshot(t, l, back) {
  popup(L('历史快照 · 只读'), details(t, l) + (back ? btn('return', L('返回'), 'soft') : ''), null, null, {
    return: back,
  })
}
function historyPanel(l = current, id = branch) {
  const events = l.events.filter((e) => id === 'main' || e.branch === id).reverse()
  popup(
    L('变更历史'),
    events
      .map((e, i) => {
        const b = [...l.branches, ...l.history].find((b) => b.id === e.branch)
        const author = e.author?.github ? who(e.author.github) : e.author?.localName || L('未记录')
        const desc = pathTitle(l, b) + ' · ' + author
        return e.task
          ? row('snapshot', activityLabel(e, l) + ' · ' + e.title, desc, i)
          : '<div><strong>' + esc(activityLabel(e, l)) + '</strong><p>' + esc(desc) + '</p></div>'
      })
      .join(''),
    null,
    null,
    { snapshot: (i) => snapshot(events[i].task, l, () => historyPanel(l, id)) },
  )
}

// The inspector lives outside the redrawn board so typing never loses its selection.
let inspector = null
function closeInspector() {
  if (inspector) clearTimeout(inspector.timer)
  inspector = null
  const pane = $('#inspector')
  pane.hidden = true
  pane.replaceChildren()
  document.body.classList.remove('inspecting')
}
async function flushInspector() {
  const i = inspector
  if (!i) return
  clearTimeout(i.timer)
  if (i.pending) await i.pending
  if (i !== inspector || !i.dirty) return
  if (!i.form.reportValidity()) throw Error(L('请检查任务名称和截止时间。'))
  i.dirty = false
  i.pending = i.save(new FormData(i.form))
  try {
    await i.pending
  } catch (e) {
    i.dirty = true
    throw e
  } finally {
    i.pending = null
  }
}
function inspect(title, html, submit, save, handlers, t, b) {
  closeInspector()
  const pane = $('#inspector')
  pane.innerHTML =
    '<form><h2>' +
    L('任务详情') +
    '<span class="space"></span>' +
    ib('hideDetails', 'close', L('关闭详情')) +
    '</h2><section>' +
    html +
    '</section></form>'
  pane.hidden = false
  document.body.classList.add('inspecting')
  const form = pane.querySelector('form')
  const i = (inspector = { form, save, handlers, id: t.id, owner: b.id, line: current.id })
  form.onsubmit = (e) => {
    e.preventDefault()
    act(flushInspector)
  }
  i.changed = () => {
    i.dirty = true
    clearTimeout(i.timer)
    i.timer = setTimeout(() => flushInspector().catch((e) => toast(e.message)), 550)
  }
  form.oninput = (e) => {
    if (!e.target.name || e.isComposing) return
    const field = e.target.name
    if (field === 'title' || field === 'notes') {
      const index = items.findIndex((x) => x.t.id === i.id && x.b.id === i.owner)
      for (const card of shell.querySelectorAll('article[data-v="' + index + '"]')) {
        if (field === 'notes' && !card.querySelector('p'))
          card.querySelector('.labels').before(document.createElement('p'))
        card.querySelector(field === 'title' ? 'b' : 'p').textContent = e.target.value
      }
    }
    i.changed()
  }
  form.onchange = (e) => {
    if (e.target.name || e.target.type === 'checkbox') i.changed()
  }
  draw()
}
