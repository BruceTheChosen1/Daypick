'use strict'

// Shared vocabulary and pure projections for the renderer and command service.
const planner = (() => {
  const icons = {
    clock: '时钟',
    'chevron.forward.2': '前进',
    checkmark: '对勾',
    'list.bullet': '列表',
    tray: '收件箱',
    flag: '旗帜',
    star: '星标',
    bookmark: '书签',
    lightbulb: '灵感',
    hammer: '工具',
    magnifyingglass: '搜索',
    eye: '查看',
    pause: '暂停',
    hourglass: '沙漏',
    calendar: '日历',
    paperplane: '发送',
  }
  const defaults = ['待处理', '进行中', '已完成'].map((name, id) => ({
    id,
    name,
    icon: Object.keys(icons)[id],
  }))
  const columns = (l) => {
    const remaining = new Map((l.columns || defaults).map((c) => [c.id, c]))
    const ordered = []
    for (const id of l.columnOrder || []) {
      if (remaining.has(id)) ordered.push(remaining.get(id))
      remaining.delete(id)
    }
    return [...ordered, ...remaining.values()]
  }
  function own(b) {
    const inherited = new Set(b.base?.map((t) => t.id))
    return b.tasks.filter((t) => !inherited.has(t.id))
  }
  const people = (t) => (t.assignee ? [t.assignee, ...(t.additionalAssignees || [])] : [])
  const tagID = (tag) => tag.name.trim().toLowerCase()
  function catalog(lines, translate = (s) => s) {
    const root = lines.find((l) => !l.spaceId || l.spaceId === l.id) || lines[0]
    const presets = {
      work: ['工作', 'blue'],
      personal: ['生活', 'green'],
      study: ['学习', 'purple'],
      followUp: ['跟进', 'orange'],
    }
    const entries = new Map()
    function add(tag, key, use) {
      const id = tagID(tag)
      if (!entries.has(id)) entries.set(id, { tag, uses: [], keys: [] })
      if (key) entries.get(id).keys.push(key)
      if (use) entries.get(id).uses.push(use)
    }
    for (const l of lines)
      if (!l.lineArchivedAt)
        for (const b of l.branches)
          for (const t of own(b)) for (const tag of t.tags || []) add(tag, null, { l, b, t })
    for (const [key, [name, color]] of Object.entries(presets)) {
      const override = root.tagPresets?.[key]
      const tag = override ? override.tag : { name: translate(name), color }
      if (tag) add(tag, key)
    }
    return { root, entries }
  }
  function quick(raw, today) {
    const [head, ...notes] = raw.split(/\s+\/\//)
    const parts = head.trim().split(/\s+/)
    const patch = {}
    if (notes.length) patch.notes = notes.join(' //').trim()
    const days = { 今天: 0, 明天: 1, 后天: 2, 後天: 2, today: 0, tomorrow: 1, '+2d': 2 }
    while (parts.length > 1) {
      const token = parts.at(-1).toLowerCase()
      if (patch.priority == null && /^[高中低]$/.test(token)) patch.priority = '高中低'.indexOf(token)
      else if (patch.priority == null && /^[p!！][123]$/.test(token)) patch.priority = Number(token[1]) - 1
      else if (patch.due == null && /^\d{1,2}[:：]\d{1,2}$/.test(token)) {
        const [h, m] = token.split(/[:：]/).map(Number)
        if (h >= 24 || m >= 60) throw Error('请输入有效时间，例如 18:30')
        patch.due = h * 60 + m
      } else if (!patch.day && Object.hasOwn(days, token)) {
        patch.day = new Date(Date.parse(today) + days[token] * 86400000).toISOString().slice(0, 10)
      } else if (!patch.day && /^(?:\d{4}[-/])?\d{1,2}[-/]\d{1,2}$/.test(token)) {
        const date = token.split(/[-/]/).map((x) => x.padStart(2, '0'))
        if (date.length === 2) date.unshift(today.slice(0, 4))
        patch.day = date.join('-')
        if (
          !Number.isFinite(Date.parse(patch.day)) ||
          !new Date(patch.day).toISOString().startsWith(patch.day)
        )
          throw Error('日期无效，请检查年月日')
      } else break
      parts.pop()
    }
    return { ...patch, title: parts.join(' ') }
  }
  return { icons, defaults, columns, own, people, tagID, catalog, quick }
})()
if (typeof module !== 'undefined') module.exports = planner
