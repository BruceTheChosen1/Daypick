'use strict'
const m = require('./model.cjs')
const commands = require('./commands.cjs')
const sync = require('./sync.cjs')
const { DeviceLogin, GitHub, repoName, person } = require('./github.cjs')
const { check, storyID } = m
const view = (s) => ({
  lines: s.lines,
  selected: s.selected,
  theme: s.theme,
  user: s.account?.user,
  repos: s.repos.map(({ pass, ...info }) => info),
  links: s.links.map(({ id, repo, dirty, last }) => ({ id, repo, dirty, last })),
})
class Service {
  constructor(data, save, clientId, transport, backup = () => {}, translate = (s) => s) {
    this.state = data || m.seed(translate)
    this.save = save
    this.backup = backup
    this.translate = translate
    this.heads = new Map()
    this.clientId = clientId
    this.transport = transport
    this.queue = Promise.resolve()
  }
  // This read-only check never queues an upload or replaces the visible workspace.
  async incoming() {
    const s = this.state
    if (!s.account) return {}
    const client = new GitHub(s.account.token, this.transport)
    const incoming = []
    const invites = client.invitations().then(
      (list) => list.length,
      () => undefined,
    )
    for (const r of s.repos) {
      const links = s.links.filter((k) => k.repo === r.name)
      if (!links.length || r.owner !== s.account.user.id) continue
      const repo = client.repo(r.name)
      const key = JSON.stringify([r.owner, r.id])
      let cached = this.heads.get(key)
      try {
        const head = await repo.head()
        if (!head) continue
        const scope = JSON.stringify(links.map((k) => [k.id, k.revision, k.last]))
        if (cached?.head !== head || cached.scope !== scope) {
          check((await repo.info()).id === r.id)
          const cat = await sync.catalog(repo, r.pass, head)
          const ids = []
          for (const k of links) {
            const entry = cat.index.stories.find((a) => a.id === k.id)
            if (!entry) continue
            const changed =
              k.revision && !cat.legacy
                ? entry.revision !== k.revision
                : !m.same(await sync.readStory(repo, r.pass, cat, k.id), k.base)
            if (changed) ids.push(k.id)
          }
          cached = { head, scope, ids }
          this.heads.set(key, cached)
        }
      } catch {
        /* Preserve verified badges on transient errors. */
      }
      incoming.push(...(cached?.ids || []).filter((id) => links.some((k) => k.id === id)))
    }
    const invitations = await invites
    if (this.state !== s) return {}
    return { incoming, invitations }
  }
  run(type, p = {}) {
    if (type === 'incoming') return this.incoming()
    const op = this.queue.then(() => this.perform(type, p))
    this.queue = op.catch(() => {})
    return op
  }
  async perform(type, p) {
    const s = structuredClone(this.state)
    const save = (extra = {}) => {
      m.validate(s.lines)
      const selectedLine = s.lines.find((a) => a.id === s.selected)
      if (selectedLine?.lineArchivedAt)
        s.selected =
          s.lines.find((a) => storyID(a) === storyID(selectedLine) && !a.lineArchivedAt)?.id || s.selected
      this.save(s)
      this.state = s
      if (!['select', 'theme', 'people', 'catalog'].includes(type)) this.undo = null
      return { data: view(s), ...extra }
    }
    const user = s.account?.user
    const github = () => new GitHub(s.account?.token, this.transport)
    const requested = p.repo && repoName(p.repo)
    const connection = s.repos.find((r) => r.name === requested)
    const selected = p.line ?? s.selected
    const l = s.lines.find((l) => l.id === selected)
    check(l, '主线不存在，请重新选择。')
    const id = storyID(l)
    const local = s.lines.filter((a) => storyID(a) === id)
    const linked = s.links.find((a) => a.id === id)
    const verify = async (r) => {
      check(r, '请先连接仓库。')
      const repo = github().repo(r.name)
      const info = await repo.info()
      check(info.id === r.id && r.owner === user.id, '仓库或账号已变化，已停止操作。')
      Object.assign(r, info)
      return repo
    }
    const requireOwner = async () => {
      const r = s.repos.find((r) => r.name === linked?.repo)
      const repo = await verify(r)
      check(r.write && r.repositoryOwner?.id === user.id, '只有仓库所有者能修改或删除共享故事。')
      return { repo, r }
    }
    const mark = () => {
      if (linked) linked.dirty = true
      const previous = this.state
      const result = save({ edited: linked?.id })
      if (['remove', 'place', 'column', 'tag', 'fork', 'renameLine', 'branch', 'edit'].includes(type)) {
        const token = require('node:crypto').randomUUID()
        this.undo = {
          token,
          id,
          lines: previous.lines,
          selected: previous.selected,
          dirty: previous.links.find((a) => a.id === id)?.dirty,
        }
        result.undo = token
      }
      return result
    }
    switch (type) {
      case 'state':
        return { data: view(s) }
      case 'undo': {
        const undo = this.undo
        check(undo && undo.id === id && p.token === undo.token, '操作已变化，无法撤销。')
        s.lines = undo.lines
        s.selected = undo.selected
        if (linked) linked.dirty = undo.dirty
        return save({ edited: linked?.dirty ? linked.id : undefined })
      }
      case 'theme':
        s.theme = s.theme === 'dark' ? 'light' : 'dark'
        return save()
      case 'select':
        check(l)
        s.selected = l.id
        return save()
      case 'newStory':
      case 'newLine': {
        const add = type === 'newLine'
        const name = p.name.trim()
        if (add) check(!local.some((a) => (a.lineName || '默认主线') === name), '主线名称已存在。')
        else check(!s.lines.some((a) => a.name === name), '故事名称已存在。')
        const a = add ? m.line(l.name, id, name) : m.line(name)
        if (add && l.nameChangedAt !== undefined) a.nameChangedAt = l.nameChangedAt
        s.lines.push(a)
        s.selected = a.id
        return add ? mark() : save()
      }
      case 'renameStory': {
        if (linked) await requireOwner()
        const name = p.name.trim()
        check(
          m.text(name) && !s.lines.some((a) => storyID(a) !== id && a.name === name),
          '故事名称为空或已存在。',
        )
        const nameChangedAt = Date.now()
        for (const a of local) Object.assign(a, { name, nameChangedAt })
        return mark()
      }
      case 'deleteStory':
      case 'leaveStory': {
        check(p.confirm === true && (type !== 'leaveStory' || linked))
        if (linked && type === 'deleteStory') {
          check(p.repo === linked.repo && !linked.dirty, '请核对仓库并先同步待提交修改。')
          const { repo, r } = await requireOwner()
          this.backup(s.lines)
          await sync.removeStory(repo, r.pass, linked)
        } else if (linked) this.backup(s.lines)
        s.links = s.links.filter((a) => a.id !== id)
        s.lines = s.lines.filter((a) => storyID(a) !== id)
        if (!s.lines.length) s.lines.push(m.line(this.translate('我的故事')))
        if (!s.lines.some((a) => a.id === s.selected)) s.selected = s.lines[0].id
        return save()
      }
      case 'renameLine':
        commands.active(l)
        check(m.text(p.name), '名称不能为空。')
        l.lineName = p.name.trim()
        l.lineNameChangedAt = Date.now()
        return mark()
      case 'archiveLine':
        commands.active(l)
        check(
          p.confirm === true && l.branches.length === 1 && l.branches[0].tasks.every((t) => t.status === 2),
          '请先手动完成全部支线和任务。',
        )
        l.lineArchivedAt = Date.now()
        return mark()
      case 'column':
        commands.column(l, p)
        return mark()
      case 'tag':
        commands.tag(local, p, user)
        return mark()
      case 'branch': {
        const b = l.branches.find((a) => a.id === p.branch)
        if (p.action === 'preview') {
          check(b && b.id !== 'main')
          return { changes: commands.changes(l, b) }
        }
        commands.branch(l, b, local, p, user)
        if (p.action === 'move' && s.selected === l.id && p.selected === b.id) s.selected = p.target
        return mark()
      }
      case 'fork': {
        commands.active(l)
        commands.pin(l)
        const slots = new Set(
          local.flatMap((a) => [...a.branches, ...a.history].map((b, i) => b.colorSlot ?? i)),
        )
        const branch = m.fork(l, p.name.trim(), user, p.parent)
        let slot = 1
        while (slots.has(slot)) slot++
        branch.colorSlot = slot
        s.selected = l.id
        return { ...mark(), branch: branch.id }
      }
      case 'place':
      case 'edit':
      case 'remove': {
        commands.active(l)
        const b = l.branches.find((b) => b.id === p.branch)
        check(b, '支线不存在。')
        const t = b.tasks.find((t) => t.id === p.task)
        if (p.task) check(t && !b.base?.some((x) => x.id === t.id), '任务不可编辑。')
        if (type === 'place') {
          check(t)
          commands.place(l, b, t, p, user)
          return mark()
        }
        if (type === 'remove') {
          check(t && p.confirm === true)
          b.tasks.splice(b.tasks.indexOf(t), 1)
          b.taskEdits = { ...b.taskEdits, [t.id]: { removed: Date.now() } }
          l.events.push({
            id: require('node:crypto').randomUUID(),
            branch: b.id,
            title: t.title,
            task: t,
            kind: '删除',
            ...(user ? { author: { github: user } } : {}),
          })
        } else {
          if (Object.hasOwn(p.patch, 'assignee') || Object.hasOwn(p.patch, 'additionalAssignees')) {
            check(linked)
            const r = s.repos.find((r) => r.name === linked.repo)
            const people = await (await verify(r)).people()
            const chosen = [p.patch.assignee, ...(p.patch.additionalAssignees || [])].filter(Boolean)
            check(
              chosen.every((c) => people.some((u) => u.id === c.id && u.login === c.login)),
              '协作者已变更，请重新选择。',
            )
            p.patch.assignee = chosen[0] ? person(chosen[0]) : null
            p.patch.additionalAssignees = chosen.length > 1 ? chosen.slice(1).map(person) : null
          }
          if (!t && p.destination) {
            const target = commands.active(local.find((a) => a.id === p.destination.line))
            const dest = target.branches.find((v) => v.id === p.destination.branch)
            check(dest, '所选支线已不存在。')
            if (target !== l) commands.include(l, target, new Set([p.patch.status]))
            m.edit(target, dest, null, p.patch, user)
            s.selected = target.id
            return mark()
          }
          const updated = m.edit(l, b, t, p.patch, user)
          if (p.destination && (p.destination.line !== l.id || p.destination.branch !== b.id)) {
            commands.transfer(l, b, updated, local, p.destination, user)
            if (l.id === s.selected) s.selected = p.destination.line
          } else if (updated === t) return { data: view(s) }
        }
        return mark()
      }
      case 'login':
        this.flow = new DeviceLogin(this.clientId, this.transport)
        return this.flow.start()
      case 'cancelLogin':
        this.flow = null
        return {}
      case 'poll': {
        check(this.flow)
        const result = await this.flow.poll()
        if (!result.token) return result
        this.flow = null
        const who = await new GitHub(result.token, this.transport).me()
        check(!user || user.id === who.id, '账号不一致，请先退出原账号。')
        s.account = { token: result.token, user: who }
        return save()
      }
      case 'logout':
        check(p.confirm)
        check(!s.links.some((i) => i.dirty), '存在未同步修改，请先同步或断开连接保留本地副本。')
        s.lines = s.lines.filter((line) => !s.links.some((k) => k.id === storyID(line)))
        if (!s.lines.length) s.lines = [m.line(this.translate('我的故事'))]
        s.repos = []
        s.links = []
        this.heads.clear()
        s.account = null
        s.selected = s.lines[0].id
        return save()
      case 'invitations':
        return { items: await github().invitations() }
      case 'answer':
        check(p.confirm)
        await github().answer(p.id, requested, p.accept === true)
        return {}
      case 'create':
        check(p.confirm)
        return { name: await github().create(p.name.trim()) }
      case 'connect': {
        check(!connection, '仓库已经连接。')
        const repo = github().repo(requested),
          info = await repo.info()
        const cat = await sync.catalog(repo, p.pass)
        if (!cat.head) check(p.pass === p.repeat, '空仓库请再次输入相同口令。')
        s.repos.push({ ...info, owner: user.id, pass: p.pass, signatures: sync.names(cat.index) })
        return save({ repo: info.name })
      }
      case 'disconnect':
        check(connection && p.confirm)
        s.links = s.links.filter((k) => k.repo !== requested)
        this.heads.clear()
        s.repos = s.repos.filter((k) => k.name !== requested)
        return save()
      case 'catalog': {
        const repo = await verify(connection),
          cat = await sync.catalog(repo, connection.pass)
        connection.signatures = sync.names(cat.index)
        return save({
          items: cat.index.stories.map(({ id, name }) => ({ id, name })),
          head: cat.head,
          legacy: !!cat.legacy,
        })
      }
      case 'join':
      case 'publish': {
        check(p.confirm === true)
        const repo = await verify(connection),
          cat = await sync.catalog(repo, connection.pass)
        check(cat.head === p.head, '仓库已更新，请重新选择故事。')
        const join = type === 'join'
        const targets = join ? (p.ids ?? [p.id]) : [id]
        check(
          Array.isArray(targets) &&
            targets.length &&
            targets.every(m.text) &&
            new Set(targets).size === targets.length,
        )
        for (const target of targets) {
          check(!s.links.some((k) => k.id === target), '故事已关联。')
          let lines,
            index = cat.index
          if (join) {
            lines = await sync.readStory(repo, connection.pass, cat, target)
            const match = s.lines.filter((a) => storyID(a) === target)
            if (match.length)
              check(m.same(match, lines), '同一编号的本机故事与仓库内容不同，已保留两边内容。')
            else {
              check(
                !s.lines.some((a) =>
                  lines.some((b) => b.id === a.id || storyID(b) === a.id || b.id === storyID(a)),
                ),
                '故事编号冲突。',
              )
              s.lines.push(...lines)
            }
            if (target === targets[0]) s.selected = lines[0].id
          } else {
            check(
              connection.write && !cat.index.stories.some((a) => a.id === id),
              '仓库不可写或故事编号重复。',
            )
            lines = local
            index = (await sync.write(repo, connection.pass, cat, lines)).index
          }
          s.links.push({
            id: target,
            repo: requested,
            base: structuredClone(lines),
            revision: cat.legacy ? null : index.stories.find((a) => a.id === target).revision,
            dirty: false,
            last: Date.now(),
          })
        }
        connection.signatures = sync.names(cat.index)
        return save()
      }
      case 'sync': {
        check(linked && linked.id === p.story && linked.repo === requested, '关联已变化，请重新选择。')
        const repo = await verify(connection)
        const keep = s.lines.filter((a) => storyID(a) !== id)
        const result = await sync.synchronize(
          repo,
          connection.pass,
          linked,
          local,
          connection.write,
          keep,
          connection.repositoryOwner?.id === user.id,
          () => this.backup(s.lines),
        )
        keep.splice(s.lines.indexOf(local[0]), 0, ...result.lines)
        s.lines = keep
        if (!keep.some((a) => a.id === s.selected)) s.selected = result.lines[0].id
        connection.signatures = result.signatures
        Object.assign(linked, {
          base: structuredClone(result.lines),
          revision: result.revision,
          last: Date.now(),
          dirty: false,
        })
        return save()
      }
      case 'people': {
        const repo = await verify(connection)
        const people = await repo.people()
        if (await repo.head())
          connection.signatures = sync.names((await sync.catalog(repo, connection.pass)).index)
        return save({ people })
      }
      case 'sent': {
        const repo = await verify(connection)
        check(connection.admin && connection.write, '仅仓库管理员可以查看已发邀请。')
        return { items: await repo.pending() }
      }
      case 'revoke':
        check(p.confirm === true)
        await (await verify(connection)).revoke(p.id, p.login, connection.id)
        return {}
      case 'invite':
        check(p.confirm)
        await (await verify(connection)).invite(p.login.trim(), connection.id)
        return {}
      case 'signature': {
        check(p.confirm)
        const repo = await verify(connection)
        check(connection.write, '没有仓库写入权限。')
        const cat = await sync.catalog(repo, connection.pass)
        check(cat.head, '请先发布一个故事。')
        const updated = await sync.write(repo, connection.pass, cat, null, {
          id: user.id,
          name: p.name.trim(),
        })
        connection.signatures = sync.names(updated.index)
        return save()
      }
      case 'import': {
        const lines = m.validate(await sync.open(p.bytes, p.pass))
        const taken = new Set(s.lines.flatMap((a) => [a.id, storyID(a)]))
        check(
          !lines.some((a) => taken.has(a.id) || taken.has(storyID(a))),
          '备份包含本机已有的故事编号，已停止导入，未覆盖数据。',
        )
        s.lines.push(...lines)
        s.selected = lines[0].id
        return save()
      }
      default:
        throw Error('不支持的操作。')
    }
  }
}
module.exports = { Service, view }
