'use strict'
let preferredLanguages = navigator.languages
let languageChoice = localStorage.getItem('interfaceLanguage') || 'system'
let language
function applyLanguage(choice, preferred = preferredLanguages) {
  preferredLanguages = preferred
  languageChoice = languages.includes(choice) ? choice : 'system'
  language = resolveLanguage(languageChoice, preferredLanguages)
  document.documentElement.lang = language
}
applyLanguage(languageChoice)
const L = (key, ...args) => translate(language, key, ...args)
const weekday = (d) => d.toLocaleDateString(language, { weekday: 'short' })
function displayColumn(c) {
  return !c.nameChangedAt && planner.defaults[c.id]?.name === c.name ? { ...c, name: L(c.name) } : c
}
function languagePanel() {
  const choices = { system: L('跟随系统'), 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', en: 'English' }
  popup(
    L('界面语言'),
    Object.entries(choices)
      .map(([k, v]) => row('changeLanguage', v, '', k, k === languageChoice ? 'check' : 'next'))
      .join(''),
    null,
    null,
    {
      changeLanguage: async (value) => {
        if (window.daypick.setLanguage) {
          const result = await window.daypick.setLanguage(value)
          if (result.error) throw Error(L(result.error))
          applyLanguage(value, result.preferred)
        } else {
          localStorage.setItem('interfaceLanguage', value)
          applyLanguage(value)
        }
        hideToast()
        closePanel()
        render()
      },
    },
  )
  for (const button of panel.querySelectorAll('[data-a=changeLanguage]'))
    button.setAttribute('aria-pressed', String(button.dataset.v === languageChoice))
}

function roleName(role) {
  const names = { admin: '管理员', maintain: '维护', write: '写入', triage: '分类', read: '读取' }
  return Object.hasOwn(names, role) ? L(names[role]) : role
}

// Read recorded activity verbatim except for known Daypick actions and generated wrappers.
function activityLabel(entry, line) {
  if (entry.task) {
    const action = entry.kind
    if (action.startsWith('移至')) {
      const recorded = action.slice(2)
      const c = planner.columns(line).find((c) => c.id === entry.task.status)
      return L('移至{0}', c?.name === recorded ? displayColumn(c).name : recorded)
    }
    return ['编辑', '新增', '修改', '移入', '移出', '删除', '调整顺序'].includes(action) ? L(action) : action
  }
  const wrappers = {
    root: ['创建故事「{0}」', '创建空间「{0}」'],
    fork: ['创建支线「{0}」', '从任务创建分支「{0}」'],
    completed: ['完成分支「{0}」'],
    deleted: ['删除分支「{0}」'],
    merge: ['合并「{0}」到空间任务'],
  }
  if (Object.hasOwn(wrappers, entry.kind)) {
    for (const key of wrappers[entry.kind]) {
      const [start, end] = key.split('{0}')
      if (entry.title.startsWith(start) && entry.title.endsWith(end))
        return L(key, entry.title.slice(start.length, -end.length))
    }
  }
  return entry.title
}
