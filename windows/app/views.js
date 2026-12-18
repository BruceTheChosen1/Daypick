'use strict'
let calendarMode = 'month',
  grouping = 'assignee',
  heatYear = new Date().getFullYear()
const glyphs = {
  'chevron.forward.2': '»',
  'list.bullet': '☷',
  tray: '⊔',
  star: '☆',
  bookmark: '▯',
  lightbulb: '☼',
  hammer: '⚒',
  eye: '◉',
  pause: 'Ⅱ',
  hourglass: '⧖',
  paperplane: '➤',
}
function statusIcon(c) {
  const key = c.icon === 'checkmark' ? 'check' : c.icon === 'magnifyingglass' ? 'search' : c.icon
  return (
    '<span class="statusIcon s' +
    c.id +
    '">' +
    (Object.hasOwn(paths, key) ? icon(key) : esc(glyphs[key] || '•')) +
    '</span>'
  )
}
function boardView(a) {
  return (
    '<div class="board">' +
    cols
      .map((c) => {
        const cards = a.filter((x) => x.t.status === c.id)
        return (
          '<div class="column" data-column="' +
          c.id +
          '"><div draggable="true" class="coltitle">' +
          btn('column', statusIcon(c) + '<span>' + esc(c.name) + '</span>', 'heading', c.id, L('编辑列表')) +
          '<small>' +
          cards.length +
          '</small></div>' +
          btn('add', icon('add'), 'plus', c.id, L('添加任务')) +
          '<div class="cards">' +
          cards.map(card).join('') +
          '</div></div>'
        )
      })
      .join('') +
    btn('column', icon('add') + L('添加列表'), 'newColumn') +
    '</div>'
  )
}
function switches(action, options, value) {
  return (
    '<nav>' +
    Object.entries(options)
      .map(([k, v]) => btn(action, v, k === value ? 'on' : '', k))
      .join('') +
    '</nav>'
  )
}
function stepDate(direction) {
  if (mode === 'heat') {
    heatYear += direction
    focusDate = null
  } else if (calendarMode === 'month') month = new Date(month.getFullYear(), month.getMonth() + direction, 1)
  else month.setDate(month.getDate() + direction * (calendarMode === 'week' ? 7 : 1))
  draw()
}
function calendarView(a) {
  const monthly = calendarMode === 'month',
    daily = calendarMode === 'day'
  const start = new Date(month.getFullYear(), month.getMonth(), monthly ? 1 : month.getDate(), 12)
  if (!daily) start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  const days = Array.from(
    { length: monthly ? 42 : daily ? 1 : 7 },
    (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12),
  )
  const title = monthly
    ? month.toLocaleDateString(language, { year: 'numeric', month: 'long' })
    : start.toLocaleDateString(language) + (daily ? '' : ' — ' + days.at(-1).toLocaleDateString(language))
  const tasks = new Map()
  for (const x of [...a].sort((a, b) => a.t.due - b.t.due)) {
    const key = x.t.day + (monthly ? '' : '/' + Math.floor(x.t.due / 60))
    if (!tasks.has(key)) tasks.set(key, [])
    tasks.get(key).push(x)
  }
  function cell(d, h) {
    const k = dateKey(d),
      key = k + (monthly ? '' : '/' + h)
    return (
      '<div class="date ' +
      (k === today() ? 'today ' : '') +
      (monthly && d.getMonth() !== month.getMonth() ? 'off' : '') +
      '" data-day="' +
      k +
      '" ' +
      (monthly ? '' : 'data-hour="' + h + '"') +
      '>' +
      btn('date', monthly ? String(d.getDate()) : '+', monthly ? '' : 'hourAdd', key, L('当天添加任务')) +
      (tasks.get(key) || [])
        .map((x) =>
          btn(
            'edit',
            time(x.t.due) + ' ' + esc(x.t.title),
            'taskmini s' + x.t.status,
            items.indexOf(x),
            x.t.title,
          ).replace('<button ', '<button draggable="true" '),
        )
        .join('') +
      '</div>'
    )
  }
  let cells = ''
  if (monthly) cells = days.map((d) => cell(d)).join('')
  else
    for (let h = 0; h < 24; h++)
      cells += '<small>' + time(h * 60) + '</small>' + days.map((d) => cell(d, h)).join('')
  const layout = monthly ? 'monthly' : daily ? 'daily' : 'weekly'
  return (
    '<div class="surface agenda"><h2>' +
    title +
    '<span class="space"></span>' +
    switches('calendarMode', { day: L('日'), week: L('周'), month: L('月') }, calendarMode) +
    ib('prev', 'back', L('上一期')) +
    btn('now', L('今天')) +
    ib('next', 'next', L('下一期')) +
    '</h2>' +
    '<div class="calendar ' +
    layout +
    '">' +
    (monthly ? '' : '<strong>' + L('时间') + '</strong>') +
    days
      .slice(0, 7)
      .map((d) => '<strong>' + weekday(d) + (monthly ? '' : ' ' + dateKey(d).slice(5)) + '</strong>')
      .join('') +
    cells +
    '</div></div>'
  )
}
function creation(t) {
  const timestamp =
    t.createdAt || current.events.find((e) => e.task?.id === t.id && e.task.createdAt)?.task.createdAt
  return timestamp ? dateKey(new Date(timestamp)) : ''
}
function heatView(a) {
  const start = heatYear + '-01-01',
    end = heatYear + '-12-31'
  const step = Math.max(2, new Set(items.flatMap((x) => planner.people(x.t).map((u) => u.id))).size)
  const begins = new Map(),
    ends = new Map()
  let deadlines = 0
  const visible = a
    .filter(({ t }) => {
      if (!t.day) return !focusDate
      const created = creation(t)
      const first = created && created < t.day ? created : t.day
      if (first > end || t.day < start) return false
      const from = first < start ? start : first
      begins.set(from, (begins.get(from) || 0) + 1)
      ends.set(t.day, (ends.get(t.day) || 0) + 1)
      if (t.day <= end) deadlines++
      return !focusDate || (from <= focusDate && focusDate <= t.day)
    })
    .sort(({ t: a }, { t: b }) => (a.day || 'z').localeCompare(b.day || 'z') || a.due - b.due)
  let cells = '',
    count = 0
  const d = new Date(heatYear, 0, 1, 12)
  cells = '<span></span>'.repeat((d.getDay() + 6) % 7)
  for (; d.getFullYear() === heatYear; d.setDate(d.getDate() + 1)) {
    const k = dateKey(d)
    count += begins.get(k) || 0
    cells += btn(
      'focus',
      '',
      'cell level' + Math.min(4, Math.ceil(count / step)) + (k === focusDate ? ' chosen' : ''),
      k,
      k + ' · ' + L('{0} 个任务', count),
    )
    count -= ends.get(k) || 0
  }
  const people = new Map(visible.flatMap((x) => planner.people(x.t).map((u) => [u.id, who(u)])))
  const groups =
    grouping === 'priority'
      ? [2, 1, 0].map((i) => [i, pri[i]])
      : grouping === 'status'
        ? cols.map((c) => [c.id, c.name])
        : [...people, [null, L('未指派')]]
  const results = groups
    .map(([id, name]) => {
      const matches = visible.filter(({ t }) =>
        grouping !== 'assignee'
          ? t[grouping] === id
          : id === null
            ? !t.assignee
            : planner.people(t).some((u) => u.id === id),
      )
      return matches.length
        ? '<h3>' +
            esc(name) +
            ' · ' +
            matches.length +
            '</h3><div class="results">' +
            matches.map(card).join('') +
            '</div>'
        : ''
    })
    .join('')
  return (
    '<div class="surface"><h2>' +
    heatYear +
    (' ' + L('年 ·') + ' ') +
    L('{0} 个截止任务', deadlines) +
    '<span class="space"></span>' +
    ib('prev', 'back', L('上一年')) +
    btn('now', L('今年')) +
    ib('next', 'next', L('下一年')) +
    '</h2><div class="heat">' +
    cells +
    '</div><div class="pair">' +
    switches('group', { assignee: L('执行人'), priority: L('优先级'), status: L('状态') }, grouping) +
    '<span class="space"></span>' +
    esc(focusDate || L('全年及无截止日期')) +
    ' · ' +
    L('{0} 个任务', visible.length) +
    '</div>' +
    (results || '<p>' + L('没有匹配的任务') + '</p>') +
    '</div>'
  )
}
function timelineView(a) {
  const overview = branch === 'main'
  const tracks = current.branches.filter((b) => overview || b.id === branch)
  if (overview) tracks.push(...current.history.filter((b) => b.state === 'completed'))
  const dates = new Set()
  const lanes = tracks.map((b, i) => {
    const archived = b.state === 'completed'
    const points = archived ? b.tasks.map((t) => ({ t, b })) : a.filter((x) => x.b === b)
    const groups = new Map()
    for (const x of points) {
      const created = creation(x.t)
      const day = x.t.day || created
      if (created) dates.add(created)
      if (day) dates.add(day)
      if (!groups.has(day)) groups.set(day, [])
      groups.get(day).push(x)
    }
    const first = current.events.find((e) => e.branch === b.id && e.task)?.task
    const fork = i && first ? creation(first) : ''
    if (fork) dates.add(fork)
    const slot = b.colorSlot ?? current.branches.indexOf(b)
    return { b, points, groups, fork, archived, tone: archived ? 'past' : 'c' + (slot % 5) }
  })
  const days = [...dates].sort()
  if (lanes.some((l) => l.groups.has(''))) days.push('')
  const turn = overview && lanes.length > 1 ? 80 + Math.floor(lanes.length / 2) * 15 : 20
  let width = turn,
    labels = '',
    year = ''
  const centers = new Map()
  for (const d of days) {
    const size = Math.max(d ? 80 : 142, 16 + 36 * Math.max(...lanes.map((l) => l.groups.get(d)?.length || 0)))
    centers.set(d, width + size / 2)
    const caption = d
      ? (year && year !== d.slice(0, 4) ? d.slice(0, 4) + '.' : '') +
        d.slice(5).split('-').map(Number).join('.')
      : L('未记录创建时间')
    labels += '<small style="left:' + width + 'px;width:' + size + 'px">' + esc(caption) + '</small>'
    width += size
    year = d.slice(0, 4)
  }
  width = Math.max(350, width + turn)
  const mainY = 74 + Math.floor(lanes.length / 2) * 82
  let drawing = '',
    buttons = '',
    legend = ''
  lanes.forEach(({ b, groups, fork, points, archived, tone }, i) => {
    const lane = i % 2 ? -Math.ceil(i / 2) : i / 2
    const y = mainY + lane * 82
    const anchors = [...groups.keys()].map((k) => centers.get(k))
    const x1 = centers.get(fork) ?? (anchors.length ? Math.min(...anchors) : turn)
    const x2 = Math.max(x1, ...anchors)
    const curve = 60 + Math.abs(lane) * 15
    let path = i
      ? 'M' +
        (x1 - curve) +
        ' ' +
        mainY +
        ' c' +
        curve * 0.55 +
        ' 0 ' +
        curve * 0.45 +
        ' ' +
        (y - mainY) +
        ' ' +
        curve +
        ' ' +
        (y - mainY)
      : 'M12 ' + mainY
    if (i && anchors.length && Math.min(...anchors) < x1) path += ' H' + Math.min(...anchors)
    path += ' H' + (archived ? x2 : width - 12)
    if (archived)
      path += ' c' + curve * 0.55 + ' 0 ' + curve * 0.45 + ' ' + (mainY - y) + ' ' + curve + ' ' + (mainY - y)
    drawing += '<path class="' + tone + '" d="' + path + '"/>'
    for (const [day, list] of groups)
      list.forEach((x, j) => {
        const left = centers.get(day) + (j - (list.length - 1) / 2) * 36
        const c = cols.find((v) => v.id === x.t.status)
        buttons +=
          '<div class="point" style="left:' +
          left +
          'px;top:' +
          y +
          'px">' +
          btn(
            archived ? 'pastTask' : 'edit',
            statusIcon(c),
            '',
            archived ? JSON.stringify([b.id, x.t.id]) : items.indexOf(x),
            x.t.title,
          ) +
          '<div class="preview">' +
          details(x.t, current) +
          '</div></div>'
      })
    legend +=
      '<span class="' +
      tone +
      '"><i class="node"></i>' +
      esc(b.id === 'main' ? lineTitle(current) : b.name) +
      ' · ' +
      points.length +
      '</span>'
  })
  const all = lanes.flatMap((l) => l.points)
  return (
    '<div class="surface timeline"><div class="grid" style="width:' +
    width +
    'px;height:' +
    (lanes.length * 82 + 45) +
    'px">' +
    labels +
    '<svg class="tracks">' +
    drawing +
    '</svg>' +
    buttons +
    '</div><div class="legend">' +
    cols
      .map(
        (c) =>
          '<span>' +
          statusIcon(c) +
          esc(c.name) +
          ' · ' +
          all.filter((x) => x.t.status === c.id).length +
          '</span>',
      )
      .join('') +
    '</div><div class="legend">' +
    legend +
    '</div>' +
    (!days.includes('') && all.some((x) => !creation(x.t))
      ? '<small>' + L('部分任务未记录创建时间') + '</small>'
      : '') +
    '</div>'
  )
}
