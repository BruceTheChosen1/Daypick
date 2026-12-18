const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { execFileSync } = require('node:child_process')
const { GitHub, DeviceLogin, repoName } = require('../app/github.cjs')
const { Service } = require('../app/service.cjs')
const m = require('../app/model.cjs'),
  s = require('../app/sync.cjs')
const pass = require('node:crypto').randomBytes(24).toString('hex')
const answer = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status })
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'daypick-win-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_AUTHOR_NAME: 'Daypick',
    GIT_COMMITTER_NAME: 'Daypick',
    GIT_AUTHOR_EMAIL: 'sync@daypick.invalid',
    GIT_COMMITTER_EMAIL: 'sync@daypick.invalid',
  }
  const remote = path.join(root, 'remote.git')
  execFileSync('git', ['init', '--bare', '-q', remote], { env })
  function git(args, input) {
    return execFileSync('git', ['--git-dir', remote, ...args], { input, env, maxBuffer: 34000000 })
  }
  const str = (args, stdin) => git(args, stdin).toString().trim()
  const branch = 'refs/heads/daypick-sync'
  const head = () => str(['for-each-ref', '--format=%(objectname)', branch])
  const access = { admin: false, push: true }
  const calls = []
  // A Git Data API double backed by real immutable Git objects and a guarded branch.
  async function transport(url, init) {
    const prefix = 'https://api.github.com/repos/demo/test'
    assert.ok(url.startsWith(prefix))
    assert.equal(init.headers.Authorization, 'Bearer fixture')
    assert.equal(init.redirect, 'error')
    const endpoint = url.slice(prefix.length)
    const body = init.body && JSON.parse(init.body)
    const id = endpoint.split('/').at(-1)
    calls.push([init.method, endpoint])
    if (!endpoint) return answer({ id: 81, full_name: 'demo/test', private: true, permissions: access })
    if (endpoint.startsWith('/collaborators?')) return answer([{ id: 72, login: 'anna', role_name: 'write' }])
    if (endpoint === '/git/ref/heads/daypick-sync')
      return head() ? answer({ ref: branch, object: { type: 'commit', sha: head() } }) : answer({}, 404)
    if (endpoint === '/git/blobs') {
      const bytes = Buffer.from(body.content, 'base64')
      assert.equal(bytes.subarray(0, 4).toString(), 'DPK1')
      for (const word of [pass, '来自 Windows', '快速上手']) assert.ok(!bytes.includes(word))
      return answer({ sha: str(['hash-object', '-w', '--stdin'], bytes) })
    }
    if (endpoint === '/git/trees') {
      assert.equal(body.tree.length, 1)
      assert.equal(body.tree[0].path, 'daypick.enc')
      return answer({ sha: str(['mktree'], '100644 blob ' + body.tree[0].sha + '\tdaypick.enc\n') })
    }
    if (endpoint === '/git/commits') {
      assert.equal(body.message, 'Encrypted snapshot')
      return answer({
        sha: str(['commit-tree', body.tree, ...body.parents.flatMap((p) => ['-p', p]), '-m', body.message]),
      })
    }
    if (endpoint === '/git/refs' || endpoint === '/git/refs/heads/daypick-sync') {
      if (init.method === 'PATCH') {
        assert.equal(body.force, false)
        git(['merge-base', '--is-ancestor', head(), body.sha])
      } else {
        assert.equal(body.ref, branch)
        assert.equal(head(), '')
      }
      git(['update-ref', branch, body.sha, head() || '0'.repeat(40)])
      return answer({})
    }
    if (endpoint.startsWith('/git/commits/'))
      return answer({ sha: id, tree: { sha: str(['rev-parse', id + '^{tree}']) } })
    if (endpoint.startsWith('/git/trees/')) {
      const sha = str(['rev-parse', id + ':daypick.enc'])
      return answer({
        tree: [
          {
            mode: '100644',
            type: 'blob',
            path: 'daypick.enc',
            sha,
            size: Number(str(['cat-file', '-s', sha])),
          },
        ],
      })
    }
    if (endpoint.startsWith('/git/blobs/'))
      return answer({
        sha: id,
        encoding: 'base64',
        content: git(['cat-file', 'blob', id]).toString('base64'),
      })
    throw Error('unexpected API call ' + endpoint)
  }
  const repo = new GitHub('fixture', transport).repo('demo/test')
  return { root, transport, repo, head, git, access, calls }
}
test('Mac encrypted legacy backup and authentication failure', async () => {
  const files = path.join(__dirname, '../../tests/Fixtures')
  const bytes = Buffer.from(fs.readFileSync(path.join(files, 'legacy-backup.base64'), 'utf8'), 'base64')
  const rows = await s.open(bytes, '备份测试密钥-e\u0301-daypick')
  assert.deepEqual(
    m.validate(rows),
    JSON.parse(fs.readFileSync(path.join(files, 'legacy-workspace.json'))).repos,
  )
  bytes[50] ^= 1
  await assert.rejects(s.open(bytes, '备份测试密钥-é-daypick'), /损坏/)
  await assert.rejects(s.seal(rows, 'tiny'), /12/)
})
test('OAuth browser flow, polling, cancellation and scope checks', async () => {
  const responses = [
    {
      user_code: 'USER-CODE',
      device_code: 'fixture',
      expires_in: 900,
      interval: 5,
      verification_uri: 'https://github.com/login/device',
    },
    { error: 'slow_down' },
    { access_token: 'fixture', token_type: 'bearer', scope: 'repo' },
  ]
  const d = new DeviceLogin('app', async (url, init) => {
    assert.equal(new URL(url).host, 'github.com')
    return answer(responses.shift())
  })
  assert.deepEqual(await d.start(), { code: 'USER-CODE', wait: 5000 })
  assert.ok((await d.poll()).wait > 0)
  d.next = 0
  assert.equal((await d.poll()).wait, 10000)
  d.next = 0
  await assert.rejects(d.poll(), /权限/)
  await assert.rejects(d.poll(), /过期/)
  assert.throws(() => repoName('https://attack.invalid/demo/test'))
  assert.equal(repoName('git@github.com:Demo/Test.git'), 'demo/test')
})
test('write one encrypted story, selective read, signature, stale head and unrelated stories', async (t) => {
  const { repo, head } = fixture(t)
  const lines = m.seed().lines,
    other = [m.line('第二个故事')]
  const first = await s.write(repo, pass, await s.catalog(repo, pass), lines)
  const next = await s.write(repo, pass, first, other, { id: 72, name: '雨' })
  assert.equal(first.index.stories[0].revision, next.index.stories[0].revision)
  assert.deepEqual(await s.readStory(repo, pass, next, lines[0].id), lines)
  await assert.rejects(s.catalog(repo, 'wrong-local-passphrase'), /口令/)
  await assert.rejects(s.write(repo, pass, first, lines), /变化/)
  assert.equal(head(), next.head)
  await assert.rejects(s.readStory(repo, pass, next, 'unknown'), /移除/)
  const wrong = structuredClone(next)
  wrong.index.stories[0].revision = next.index.stories[1].revision
  await assert.rejects(s.readStory(repo, pass, wrong, lines[0].id), /不一致/)
})
test('login secret isolation, publish confirmation, read-only join, assignment, scope and admin gate', async (t) => {
  const { transport, access, head, calls } = fixture(t)
  const acct = { token: 'fixture', user: { id: 72, login: 'anna' } }
  const device = () => new Service({ ...m.seed(), account: acct }, () => {}, 'app', transport)
  const a = device(),
    b = device(),
    repo = 'demo/test'
  const local = a.state.selected
  const publicView = await a.run('connect', { repo, pass, repeat: pass })
  assert.ok(!JSON.stringify(publicView).includes(pass) && !JSON.stringify(publicView).includes('fixture'))
  await assert.rejects(a.run('publish', { repo, head: '' }))
  assert.equal(head(), '')
  await a.run('publish', { repo, head: '', confirm: true })
  await a.run('signature', { repo, name: '云', confirm: true })
  const old = head()
  await b.run('connect', { repo, pass })
  const cat = await b.run('catalog', { repo })
  await b.run('join', { id: local, repo, head: cat.head, confirm: true })
  assert.equal(head(), old)
  assert.equal(b.state.repos[0].signatures['72'], '云')
  await assert.rejects(b.run('invite', { repo, login: 'bob', confirm: true }), /管理员/)
  assert.ok(!calls.some(([method]) => method === 'PUT'))
  const task = b.state.lines.find((l) => l.id === local).branches[0].tasks[0].id
  await assert.rejects(
    b.run('edit', { branch: 'main', task, patch: { assignee: { id: 99, login: 'fake' } } }),
    /协作者/,
  )
  await b.run('edit', { branch: 'main', task, patch: { assignee: acct.user } })
  await b.run('newStory', { name: '私人' })
  const params = { line: local, story: local, repo }
  access.push = false
  await assert.rejects(b.run('sync', params), /写入权限/)
  assert.equal(head(), old)
  access.push = true
  await b.run('sync', params)
  await a.run('sync', params)
  assert.equal(a.state.lines[0].branches[0].tasks[0].assignee.login, 'anna')
  assert.equal((await a.run('catalog', { repo })).items.length, 1)
  await b.run('logout', { confirm: true })
  assert.equal(b.state.lines.length, 2)
  assert.equal(b.state.account, null)
})
test('same-field and delete/edit conflict preserve both sides', () => {
  const base = m.seed().lines,
    a = structuredClone(base),
    b = structuredClone(base)
  a[0].branches[0].tasks[0].notes = 'left'
  b[0].branches[0].tasks[0].notes = 'right'
  assert.throws(() => m.merge(base, a, b), /保留/)
  a[0].branches[0].tasks.shift()
  assert.throws(() => m.merge(base, a, b), /保留/)
})
test(
  'Mac reads Windows, edits, Windows merges independent fields, Mac verifies',
  { skip: !process.env.DAYPICK_TEST_BRIDGE },
  async (t) => {
    const { root, repo } = fixture(t)
    const base = m.seed().lines,
      l = base[0],
      b = l.branches[0]
    m.edit(
      l,
      b,
      b.tasks[0],
      {
        title: '来自 Windows',
        priority: 1,
        assignee: { id: 72, login: 'anna' },
        additionalAssignees: [{ id: 73, login: 'lee' }],
      },
      { id: 72, login: 'anna' },
    )
    base.push(m.line(l.name, l.id, '验收主线'))
    await s.write(repo, pass, await s.catalog(repo, pass), base, { id: 72, name: '雨' })
    const bridge = (mode) =>
      execFileSync(process.env.DAYPICK_TEST_BRIDGE, [root, mode], {
        encoding: 'utf8',
        env: { ...process.env, DAYPICK_TEST_PASSPHRASE: pass },
      })
    assert.match(bridge('write'), /Mac published/)
    const mine = structuredClone(base),
      branch = mine[0].branches[0]
    m.edit(mine[0], branch, branch.tasks[0], { priority: 0 }, { id: 72, login: 'anna' })
    const result = await s.synchronize(repo, pass, { id: l.id, base }, mine, true)
    assert.equal(result.lines[0].branches[0].tasks[0].notes, 'Mac 已更新')
    assert.match(bridge('verify'), /Mac verified/)
    const line = result.lines[1].id
    const svc = new Service({ ...m.seed(), lines: result.lines, selected: line }, () => {})
    await svc.run('column', { name: '复核', icon: 'eye' })
    const status = svc.state.lines[1].columns.at(-1).id
    await svc.run('column', { id: status, target: 0 })
    const { branch: target } = await svc.run('fork', { name: '互通' })
    await svc.run('edit', {
      line: l.id,
      branch: 'main',
      task: b.tasks[0].id,
      patch: {},
      destination: { line, branch: target },
    })
    await svc.run('place', { line, branch: target, task: b.tasks[0].id, status })
    await svc.run('branch', { line, branch: target, action: 'completed', all: true, confirm: true })
    await svc.run('archiveLine', { line, confirm: true })
    await s.write(repo, pass, await s.catalog(repo, pass), svc.state.lines)
    assert.match(bridge('archive'), /Mac verified archive/)
  },
)

test('invitations bind to the requested repository, recheck admin and leave existing roles alone', async () => {
  const actions = []
  const rights = { push: true }
  const transport = async (url, init) => {
    const path = new URL(url).pathname
    if (init.method !== 'GET') {
      actions.push([init.method, path, init.body])
      return answer(null, 204)
    }
    if (path === '/user/repository_invitations')
      return answer([{ id: 51, repository: { full_name: 'demo/one' }, inviter: { login: 'anna' } }])
    if (path.endsWith('/permission'))
      return answer({ permission: path.includes('/existing/') ? 'read' : 'none' })
    if (path === '/repos/demo/two')
      return answer({ id: 11, full_name: 'demo/two', permissions: rights, private: true })
    throw Error('unexpected')
  }
  const client = new GitHub('fixture', transport),
    repo = client.repo('demo/two')
  await assert.rejects(client.answer(51, 'demo/two', true), /变更/)
  await assert.rejects(repo.invite('lee', 11), /管理员/)
  rights.admin = true
  await assert.rejects(repo.invite('lee', 12), /管理员/)
  await assert.rejects(repo.invite('existing', 11), /角色/)
  assert.deepEqual(actions, [])
  await client.answer(51, 'demo/one', true)
  await client.answer(51, 'demo/one', false)
  await repo.invite('lee', 11)
  assert.deepEqual(actions, [
    ['PATCH', '/user/repository_invitations/51', undefined],
    ['DELETE', '/user/repository_invitations/51', undefined],
    ['PUT', '/repos/demo/two/collaborators/lee', JSON.stringify({ permission: 'push' })],
  ])
})
test('duplicate story/line ids and unsafe column ids block writes', async (t) => {
  const { repo, head, calls } = fixture(t)
  const base = m.seed().lines,
    id = base[0].id
  const invalid = structuredClone(base)
  invalid[0].columns = [0, 1, 2, '"><img>'].map((id) => ({ id, name: String(id) }))
  assert.throws(() => m.validate(invalid))
  const other = m.line('个人')
  const imported = m.line(base[0].name, id, '另一条主线')
  imported.id = other.id
  const next = await s.write(repo, pass, await s.catalog(repo, pass), [...base, imported])
  const local = structuredClone(base)
  local[0].branches[0].tasks[0].notes = 'changed locally'
  calls.length = 0
  await assert.rejects(s.synchronize(repo, pass, { id, base }, local, true, [other]))
  assert.ok(calls.every(([method]) => method === 'GET'))
  assert.equal(next.head, head())
})
test('failed local persistence preserves previous state and unknown fields', async () => {
  const seed = m.seed()
  seed.lines[0].opaque = { custom: 'extension' }
  const svc = new Service(seed, () => {
    throw Error('保存失败')
  })
  const initial = structuredClone(seed)
  await assert.rejects(
    svc.run('edit', { branch: 'main', task: seed.lines[0].branches[0].tasks[0].id, patch: { notes: 'new' } }),
    /保存/,
  )
  assert.deepEqual(svc.state, initial)
})

test('private history uses the signed-in handle, never a repository alias, and omits authors after logout', async () => {
  const user = { id: 72, login: 'anna' }
  const state = m.seed()
  state.lines[0].events[0].author = { localName: '历史署名' }
  state.account = { user, token: 'fixture' }
  state.repos.push({ name: 'demo/test', signatures: { 72: '仓库署名' } })
  const svc = new Service(state, () => {})
  const events = () => svc.state.lines[0].events
  const branch = 'main'
  await svc.run('edit', { branch, patch: { title: '私人任务', day: m.day() } })
  const task = events().at(-1).task.id
  assert.deepEqual(events().at(-1).author, { github: user })
  await svc.run('fork', { name: '私人支线' })
  assert.deepEqual(events().at(-1).author, { github: user })
  await svc.run('remove', { task, branch, confirm: true })
  assert.deepEqual(events().at(-1).author, { github: user })
  const history = structuredClone(events())
  await svc.run('logout', { confirm: true })
  await svc.run('edit', { branch, patch: { title: '离线任务', day: m.day() } })
  assert.equal(Object.hasOwn(events().at(-1), 'author'), false)
  assert.deepEqual(events().slice(0, -1), history)
  assert.equal(events()[0].author.localName, '历史署名')
  assert.equal(svc.state.links.length, 0)
})

test('archive requires explicit completion, is immutable and permits an empty story', async () => {
  const svc = new Service(null, () => {})
  const line = svc.state.selected,
    b = svc.state.lines[0].branches[1],
    task = b.tasks[0]
  const complete = { line, branch: b.id, action: 'completed', confirm: true }
  await assert.rejects(svc.run('archiveLine', { line, confirm: true }), /手动/)
  await assert.rejects(svc.run('branch', complete), /未完成/)
  await svc.run('branch', { ...complete, all: true })
  assert.equal(svc.state.lines[0].history[0].tasks[0].status, 2)
  await assert.rejects(svc.run('edit', { branch: b.id, task: task.id, patch: { title: 'x' } }))
  await assert.rejects(svc.run('archiveLine', { line, confirm: true }), /手动/)
  for (const t of svc.state.lines[0].branches[0].tasks)
    await svc.run('edit', { branch: 'main', task: t.id, patch: { status: 2 } })
  await svc.run('archiveLine', { line, confirm: true })
  const archived = structuredClone(svc.state.lines[0])
  assert.ok(archived.lineArchivedAt)
  assert.equal(svc.state.lines.length, 1)
  for (const type of ['fork', 'edit', 'remove', 'place', 'column', 'renameLine'])
    await assert.rejects(
      svc.run(type, { line, name: 'x', branch: 'main', patch: { title: 'x', day: m.day() } }),
      /归档/,
    )
  await svc.run('newLine', { name: '接续' })
  assert.equal(svc.state.selected, svc.state.lines[1].id)
  assert.deepEqual(svc.state.lines[0], archived)
})
test('column identity, ordering and cross-line moves preserve history, ownership and extension fields', async () => {
  const svc = new Service(null, () => {})
  const line = svc.state.selected
  const task = svc.state.lines[0].branches[0].tasks[0]
  task.extra = { v: 7 }
  await svc.run('column', { name: '审核', icon: 'eye' })
  const status = svc.state.lines[0].columns[3].id
  await svc.run('column', { id: status, target: 0 })
  await svc.run('column', { id: 2, name: '结束', icon: 'flag' })
  assert.deepEqual(svc.state.lines[0].columnOrder, [status, 0, 1, 2])
  await svc.run('place', { branch: 'main', task: task.id, status })
  await svc.run('newLine', { name: '第二条' })
  const dest = svc.state.selected
  const { branch } = await svc.run('fork', { name: '验收' })
  const before = structuredClone(svc.state.lines)
  const move = { line, branch: 'main', task: task.id, patch: {}, destination: { line: dest, branch } }
  await svc.run('edit', move)
  const [source, target] = svc.state.lines
  assert.equal(source.events.at(-1).kind, '移出')
  assert.equal(target.events.at(-1).kind, '移入')
  assert.equal(target.columns[3].id, status)
  assert.equal(target.branches[1].tasks[0].createdAt, task.createdAt)
  assert.deepEqual(target.branches[1].tasks[0].extra, { v: 7 })
  const remote = structuredClone(before),
    b = remote[0].branches[0]
  m.edit(remote[0], b, b.tasks[0], { notes: '独立改动' })
  const result = m.merge(before, svc.state.lines, remote)
  assert.equal(result[1].branches[1].tasks[0].notes, '独立改动')
  assert.equal(
    result[0].branches[0].tasks.some((t) => t.id === task.id),
    false,
  )
  await svc.run('newStory', { name: '独立' })
  await assert.rejects(
    svc.run('edit', {
      ...move,
      line: dest,
      branch,
      destination: { line: svc.state.selected, branch: 'main' },
    }),
  )
})
test('tags affect active originals only, branch moves and merges keep snapshots', async () => {
  const svc = new Service(null, () => {})
  const l = svc.state.lines[0],
    t = l.branches[0].tasks[0]
  const { branch } = await svc.run('fork', { name: '衍生', parent: t.id })
  const params = { branch, line: l.id }
  await svc.run('branch', { ...params, action: 'rename', name: '重命名' })
  const tag = t.tags[0]
  await svc.run('tag', { id: tag.name, count: 1, tag: { name: '新标签', color: 'teal' } })
  const current = svc.state.lines[0]
  assert.equal(current.branches[0].tasks[0].tags[0].name, '新标签')
  assert.deepEqual(current.branches.at(-1).base[0].tags, t.tags)
  assert.deepEqual(current.branches.at(-1).tasks[0].tags, t.tags)
  assert.deepEqual(current.events.find((e) => e.task?.id === t.id).task.tags, t.tags)
  await svc.run('edit', { branch, patch: { title: '合并任务', day: m.day() } })
  const preview = await svc.run('branch', { ...params, action: 'preview' })
  assert.equal(preview.changes.length, 1)
  await svc.run('newLine', { name: '目标' })
  const target = svc.state.selected
  await svc.run('branch', { ...params, action: 'move', target })
  await svc.run('branch', { line: target, branch, action: 'merge', confirm: true })
  const other = svc.state.lines[1]
  assert.equal(other.branches[0].tasks[0].title, '合并任务')
  assert.equal(other.history[0].count, 1)
  assert.equal(other.events.at(-1).source, branch)
})
test('encrypted group timestamps resolve competing edits, ties and deletion', () => {
  const base = m.seed().lines,
    left = structuredClone(base),
    right = structuredClone(base)
  const id = base[0].branches[0].tasks[0].id
  for (const [version, stamp] of [
    [left, 300],
    [right, 200],
  ]) {
    const b = version[0].branches[0]
    m.edit(version[0], b, b.tasks[0], { title: String(stamp), due: stamp })
    Object.assign(b.taskEdits[id], { title: stamp, deadline: 100 })
  }
  const result = m.merge(base, left, right)[0].branches[0].tasks[0]
  assert.equal(result.title, '300')
  assert.equal(result.due, 200)
  const b = right[0].branches[0]
  b.tasks.shift()
  b.taskEdits[id] = { removed: 299 }
  assert.equal(m.merge(base, left, right)[0].branches[0].tasks[0].title, '300')
  b.taskEdits[id].removed = 301
  assert.ok(!m.merge(base, left, right)[0].branches[0].tasks.some((t) => t.id === id))
})
test('quick entry parses Mac shortcuts and rejects malformed times', () => {
  const { quick } = require('../app/planner.js')
  assert.deepEqual(quick('提交 明天 8：15 高 // 补充', '2024-02-28'), {
    title: '提交',
    day: '2024-02-29',
    due: 495,
    priority: 0,
    notes: '补充',
  })
  assert.throws(() => quick('提交 25:01', '2025-01-01'))
  assert.throws(() => quick('提交 2/29', '2025-01-01'))
})

test('polling checks only the directory, isolates invitations and does not upload or apply edits', async (t) => {
  const { repo, transport, calls } = fixture(t)
  const state = m.seed()
  const id = state.selected
  let cat = await s.write(repo, pass, await s.catalog(repo, pass), state.lines)
  state.account = { token: 'fixture', user: { id: 72, login: 'anna' } }
  state.repos = [{ name: 'demo/test', id: 81, owner: 72, pass }]
  state.links = [
    {
      id,
      repo: 'demo/test',
      base: structuredClone(state.lines),
      revision: cat.index.stories[0].revision,
      last: 1,
    },
  ]
  const svc = new Service(
    state,
    () => {},
    'app',
    async (url, init) =>
      url.includes('/user/repository_invitations')
        ? answer([{ id: 8, repository: { full_name: 'sample/team' } }])
        : transport(url, init),
  )
  cat = await s.write(repo, pass, cat, [m.line('不参与的故事')])
  calls.length = 0
  assert.deepEqual(await svc.run('incoming'), { invitations: 1, incoming: [] })
  assert.equal(calls.filter(([, p]) => p.startsWith('/git/blobs/')).length, 1)
  calls.length = 0
  await svc.run('incoming')
  assert.deepEqual(calls, [['GET', '/git/ref/heads/daypick-sync']])
  const remote = structuredClone(state.lines)
  remote[0].branches[0].tasks[0].title = '来自其他设备'
  await s.write(repo, pass, cat, remote)
  calls.length = 0
  assert.deepEqual(await svc.run('incoming'), { invitations: 1, incoming: [id] })
  assert.ok(calls.every(([method]) => method === 'GET'))
  assert.equal(calls.filter(([, p]) => p.startsWith('/git/blobs/')).length, 1)
  assert.notDeepEqual(svc.state.lines, remote)
  await svc.run('sync', { repo: 'demo/test', story: id })
  assert.deepEqual(await svc.run('incoming'), { invitations: 1, incoming: [] })
  assert.deepEqual(svc.state.lines, remote)
  await svc.run('leaveStory', { confirm: true })
  assert.deepEqual(await svc.run('incoming'), { invitations: 1, incoming: [] })
})
test('shared story ownership is checked on commands and again at publication', async (t) => {
  const { transport, head, repo } = fixture(t)
  const state = m.seed(),
    user = { id: 72, login: 'anna' }
  state.account = { user, token: 'fixture' }
  let owner = { id: 73, login: 'demo' }
  const svc = new Service(
    state,
    () => {},
    'app',
    async (url, init) => {
      const response = await transport(url, init)
      if (url.endsWith('/repos/demo/test')) return answer({ ...(await response.json()), owner })
      return response
    },
  )
  const params = { repo: 'demo/test', confirm: true }
  await svc.run('connect', { ...params, pass, repeat: pass })
  await svc.run('publish', { ...params, head: '' })
  const story = svc.state.selected
  const old = head()
  await assert.rejects(svc.run('renameStory', { name: '其他名称' }), /所有者/)
  await assert.rejects(svc.run('deleteStory', params), /所有者/)
  owner = user
  await assert.rejects(svc.run('deleteStory', params), /最后/)
  await svc.run('renameStory', { name: '其他名称' })
  owner = { id: 73, login: 'demo' }
  await assert.rejects(svc.run('sync', { ...params, story }), /所有者/)
  assert.equal(head(), old)
  owner = user
  await svc.run('sync', { ...params, story })
  assert.equal((await s.catalog(repo, pass)).index.stories[0].name, '其他名称')
  const second = m.line('保留')
  await s.write(repo, pass, await s.catalog(repo, pass), [second])
  await svc.run('deleteStory', params)
  assert.deepEqual(
    (await s.catalog(repo, pass)).index.stories.map((s) => s.id),
    [second.id],
  )
})

test('concurrent edits block an unseen archive, and a rename follows new sibling lines', () => {
  const base = [m.line('原始故事')]
  m.edit(base[0], base[0].branches[0], null, { title: '归档时已完成', day: m.day(), status: 2 })
  const l = structuredClone(base),
    r = structuredClone(base)
  l[0].lineArchivedAt = Date.now()
  const b = r[0].branches[0]
  m.edit(r[0], b, b.tasks[0], { notes: '并发编辑' })
  assert.throws(() => m.merge(base, l, r), /保留/)
  assert.throws(() => m.merge(base, r, l), /保留/)
  const renamed = structuredClone(base)
  Object.assign(renamed[0], { name: '新名称', nameChangedAt: Date.now() })
  r.push(m.line(r[0].name, r[0].id, '新增主线'))
  assert.deepEqual(
    m.merge(base, r, renamed).map((l) => l.name),
    ['新名称', '新名称'],
  )
  assert.equal(r[1].name, '原始故事')
})

test('joining selected stories is atomic and never publishes a local draft', async (t) => {
  const { repo, transport, calls } = fixture(t)
  const first = m.line('甲'),
    second = m.line('乙'),
    other = m.line('丙')
  let cat = await s.catalog(repo, pass)
  for (const line of [first, second, other]) cat = await s.write(repo, pass, cat, [line])
  const state = m.seed()
  state.account = { user: { id: 72, login: 'anna' }, token: 'fixture' }
  const svc = new Service(state, () => {}, 'app', transport)
  const name = 'demo/test'
  await svc.run('connect', { repo: name, pass })
  const params = { repo: name, head: cat.head, confirm: true }
  calls.length = 0
  await assert.rejects(svc.run('join', { ...params, ids: [first.id, 'missing'] }))
  assert.deepEqual(svc.state.lines, state.lines)
  assert.deepEqual(svc.state.links, [])
  await svc.run('join', { ...params, ids: [second.id, first.id] })
  assert.equal(svc.state.selected, second.id)
  assert.deepEqual(
    svc.state.links.map((k) => k.id),
    [second.id, first.id],
  )
  assert.deepEqual(svc.state.lines, [...state.lines, second, first])
  assert.ok(calls.every(([method, url]) => method === 'GET' && !url.includes(cat.index.stories[2].revision)))
})
test('undo restores the most recent local edit only, never an archive or a synced change', async () => {
  const svc = new Service(null, () => {})
  const l = svc.state.lines[0],
    b = l.branches[0],
    t = b.tasks[0]
  const prev = structuredClone(svc.state)
  const removed = await svc.run('remove', { branch: b.id, task: t.id, confirm: true })
  await assert.rejects(svc.run('undo', { token: 'stale' }))
  await svc.run('undo', { token: removed.undo })
  assert.deepEqual(svc.state, prev)
  await assert.rejects(svc.run('undo', { token: removed.undo }))
  await svc.run('newLine', { name: '待归档' })
  const change = await svc.run('renameLine', { name: '归档' })
  const archived = await svc.run('archiveLine', { confirm: true })
  assert.equal(archived.undo, undefined)
  await assert.rejects(svc.run('undo', { token: change.undo }))
})
test('sent invitation withdrawal verifies live admin access and login', async () => {
  let admin = true
  const calls = []
  const api = new GitHub('fixture', async (url, init) => {
    const path = new URL(url).pathname
    if (init.method !== 'GET') {
      calls.push([init.method, path])
      return answer(null, 204)
    }
    if (path.endsWith('/invitations')) return answer([{ id: 99, invitee: { id: 28, login: 'fern' } }])
    return answer({ id: 12, full_name: 'team/code', permissions: { admin, push: true } })
  })
  const repo = api.repo('team/code')
  await assert.rejects(repo.revoke(99, 'notfern', 12))
  admin = false
  await assert.rejects(repo.revoke(99, 'fern', 12))
  assert.deepEqual(calls, [])
  admin = true
  await repo.revoke(99, 'fern', 12)
  assert.deepEqual(calls, [['DELETE', '/repos/team/code/invitations/99']])
})
