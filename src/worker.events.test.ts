// 1-C: activation / deactivation and the workspace events, as they behave today (characterization of
// the non-pending Rules in orca-events/*.feature). Fake machine and fake timers only.
import { afterEach, assert, hostError, test } from 'orca/testing'
import {
  finish,
  fireHook,
  linuxBox,
  mappingsJson,
  mountRouter,
  routerReady,
  waitFor,
  worktreeShowJson,
  type BoxOptions,
  type BoxWorkspace,
  type FakeMachine,
  type Router,
  type RouterHost
} from './testkit'

let router: Router | undefined
afterEach(() => router?.close())

const CCSWAP = '/home/u/.local/bin/ccswap'
const MAPPINGS = '/home/u/.local/share/claude-swap/mappings.json'
const ACCOUNTS = { claude: [{ email: 'b@x.com' }, { email: 'c@x.com' }, { email: 'work@example.com' }], codex: [{ email: 'client@example.com' }] }

async function mount(box: BoxOptions = {}, host: RouterHost = {}, ready = true): Promise<Router> {
  const m: FakeMachine = linuxBox({ accounts: ACCOUNTS, ...box })
  router = await mountRouter(m, host)
  if (ready) await routerReady(router)
  return router
}

const ctx = (workspaceId: string) => ({ workspaceId, branch: 'main', displayName: workspaceId, terminals: [] })
const statusCalls = (r: Router) => r.worker.host.callsOf('statusBar.update') as { id: string; text: string; tone: string; tooltip: string }[]

/** Emits workspace.changed and returns the status bar it ends up with. */
async function focus(r: Router, workspaceId: string | null) {
  const before = statusCalls(r).length
  await r.worker.emit('workspace.changed', { context: workspaceId ? ctx(workspaceId) : null })
  await waitFor(() => statusCalls(r).length > before)
  return statusCalls(r).at(-1)!
}

const created = (workspaceId: string, path = '/home/u/orca/ws/goby') => ({ workspaceId, kind: 'worktree' as const, path, branch: 'main' })

/** A scripted `orca worktree show` for one workspace; each answer comes from `answers` in turn (the last repeats). */
function showScript(r: Router, id: string, answers: BoxWorkspace[]): { shows: () => number } {
  let n = 0
  r.machine.script({
    match: new RegExp(`^orca-ide worktree show --worktree id:${id} --json$`),
    respond: () => ({ stdout: worktreeShowJson(answers[Math.min(n++, answers.length - 1)]) })
  })
  return { shows: () => n }
}

const ACTIVATE = '[orca-events/啟用plugin]'
const CREATED = '[orca-events/新workspace建立]'
const REMOVED = '[orca-events/workspace移除]'
const FOCUS = '[orca-events/切換聚焦workspace]'

// ---------------------------------------------------------------- 啟用plugin

test(`${ACTIVATE} 啟用時先載入 storage 的 topology 與本機設定才回到 Orca — 重啟後 hook 立即用已知的上下層`, async () => {
  const r = await mount(
    { claudeBindings: { '/home/u/.orca/bots/pm': 'c@x.com' } },
    {
      storage: {
        topology: {
          w2: { id: 'w2', path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot', gitRoot: null, at: 0 },
          bot: { id: 'bot', path: '/home/u/.orca/bots/pm', name: 'PM bot', parent: null, gitRoot: null, at: 0 }
        }
      }
    },
    false
  )
  // No routerReady: the hook must already answer from storage and mappings.json, with no Orca CLI.
  const { decision } = await fireHook(r.worker, { agent: 'claude', workspaceId: 'w2', workspaceKind: 'worktree', command: 'claude', env: {} })
  assert.equal(decision.kind, 'continue')
  if (decision.kind === 'continue') assert.equal(decision.event.command, `${CCSWAP} run c@x.com --`)
  await finish(r)
})

test(`${ACTIVATE} 讀聚焦的 workspace，背景讀完帳號後更新狀態列 — 啟用後狀態列顯示目前帳號`, async () => {
  const r = await mount({ claudeBindings: { '/home/u/DEV/client': 'b@x.com' } }, { readContext: ctx('w1'), known: [{ id: 'w1', path: '/home/u/DEV/client', name: 'client' }] })
  await waitFor(() => statusCalls(r).length > 0)
  const bar = statusCalls(r).at(-1)!
  assert.deepEqual({ id: bar.id, text: bar.text, tone: bar.tone }, { id: 'account', text: 'Claude Code: b', tone: 'accent' })
  await finish(r)
})

test(`${ACTIVATE} workspace.readContext 失敗視為沒有聚焦 — 狀態列為「帳號：預設」`, async () => {
  const r = await mount(
    {},
    {
      results: {
        'workspace.readContext': () => {
          throw hostError('action_failed', 'boom')
        }
      }
    }
  )
  await waitFor(() => statusCalls(r).length > 0)
  assert.deepEqual({ text: statusCalls(r).at(-1)!.text, tone: statusCalls(r).at(-1)!.tone }, { text: '帳號：預設', tone: 'neutral' })
  await finish(r)
})

for (const [ms, triggered] of [[10_000, false], [15_000, true]] as const) {
  test(`${ACTIVATE} 啟用 15 秒後才第一次自動設定 — 經過 ${ms / 1000} 秒 ${triggered ? '已觸發' : '尚未觸發'}`, async () => {
    const r = await mount({ ccswap: false })
    r.machine.timers.fire(ms)
    if (triggered) {
      await waitFor(() => typeof r.host.data().storage.autoInstallAt === 'number')
    } else {
      await new Promise((resolve) => setTimeout(resolve, 60))
      assert.equal(r.host.data().storage.autoInstallAt, undefined)
    }
    await finish(r)
  })
}

test(`${ACTIVATE} 定時器：每 30 秒、10 分鐘、5 分鐘 — 三個 interval 的週期，與 15 秒的一次性自動設定`, async () => {
  const r = await mount({ orcaCli: true, workspaces: [{ id: 'k1', path: '/home/u/orca/ws/k1' }] })
  const pending = r.machine.timers.pending().map((t) => `${t.inMs}/${t.every}`).sort()
  assert.deepEqual(pending, ['15000/null', '30000/30000', '300000/300000', '600000/600000'].sort())
  const read: string[] = []
  const original = r.machine.readFile
  r.machine.readFile = async (p) => (read.push(p), original(p))
  const lists = () => r.machine.calls.filter((c) => c.line === 'ccswap list --json').length
  const scans = () => r.machine.calls.filter((c) => c.line === 'orca-ide worktree list --json').length
  const [list0, scan0] = [lists(), scans()]
  r.machine.timers.fire(60_000)
  await waitFor(() => read.filter((p) => p === MAPPINGS).length >= 2)
  assert.equal(lists(), list0, '10 minutes have not passed: ccswap accounts are not re-read yet')
  r.machine.timers.fire(10 * 60_000 - 60_000)
  await waitFor(() => lists() > list0 && scans() > scan0)
  assert.ok(r.worker.posts.some((p) => p.event === 'state.changed'))
  await finish(r)
})

test(`${ACTIVATE} 停用時清除所有定時器（含尚未觸發的自動設定） — 停用後不再自動設定`, async () => {
  const r = await mount({ ccswap: false })
  r.machine.timers.fire(5_000)
  await r.worker.deactivate()
  assert.deepEqual(r.machine.timers.pending(), [])
  r.machine.timers.fire(20_000)
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(r.host.data().storage.autoInstallAt, undefined)
  await finish(r)
})

// ---------------------------------------------------------------- 新workspace建立

test(`${CREATED} 沒有 Orca CLI 或查詢失敗時不記錄任何東西 — 沒有 Orca CLI`, async () => {
  const r = await mount()
  await r.worker.emit('workspace.created', created('w5'))
  await waitFor(() => 'topology' in r.host.data().storage)
  assert.deepEqual(Object.keys(r.host.data().storage.topology as object), [])
  await finish(r)
})

test(`${CREATED} 立即查一次、3 秒後再查一次，每次查完存進 storage — 第二次查詢才拿到上層`, async () => {
  const r = await mount({ orcaCli: true })
  const show = showScript(r, 'w5', [
    { id: 'w5', path: '/home/u/orca/ws/goby', name: 'goby' },
    { id: 'w5', path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot' }
  ])
  await r.worker.emit('workspace.created', created('w5'))
  const topo = () => r.host.data().storage.topology as Record<string, { path: string; name: string; parent: string | null }>
  await waitFor(() => !!topo()?.w5)
  assert.equal(topo().w5.parent, null)
  assert.equal(show.shows(), 1)
  r.machine.timers.fire(3_000)
  await waitFor(() => topo().w5.parent === 'id:bot')
  assert.deepEqual({ path: topo().w5.path, name: topo().w5.name, parent: topo().w5.parent }, { path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot' })
  assert.equal(show.shows(), 2)
  await finish(r)
})

for (const [path, gitRoot] of [
  ['/home/u/orca/ws/fish', '/home/u/DEV/client'],
  ['/home/u/DEV/client', '/home/u/DEV/client'],
  ['/home/u/notes', null]
] as const) {
  test(`${CREATED} 記錄 workspace 時一併記下它的原 repo — ${path} → ${gitRoot ?? '不是 git'}`, async () => {
    const r = await mount({ orcaCli: true, gitRoots: gitRoot ? { [path]: gitRoot } : {} })
    showScript(r, 'w5', [{ id: 'w5', path, name: 'n' }])
    await r.worker.emit('workspace.created', created('w5', path))
    const topo = () => r.host.data().storage.topology as Record<string, { gitRoot: string | null }>
    await waitFor(() => !!topo()?.w5)
    assert.equal(topo().w5.gitRoot, gitRoot)
    await finish(r)
  })
}

test(`${CREATED} 同一個 workspace 同時被查詢時共用同一次查詢 — 同時通知 2 次只執行一次 worktree show`, async () => {
  const r = await mount({ orcaCli: true })
  const show = showScript(r, 'w5', [{ id: 'w5', path: '/home/u/orca/ws/goby', name: 'goby' }])
  await Promise.all([r.worker.emit('workspace.created', created('w5')), r.worker.emit('workspace.created', created('w5'))])
  assert.equal(show.shows(), 1)
  await finish(r)
})

// ---------------------------------------------------------------- workspace移除

test(`${REMOVED} 移除該 workspace 的所有 topology 紀錄並存回 storage，其他 workspace 不受影響 — 移除後遺忘`, async () => {
  const node = (id: string) => ({ id, path: `/home/u/${id}`, name: null, parent: null, gitRoot: null, at: 0 })
  const r = await mount({}, { storage: { topology: { 'id:w5': node('w5'), w5: node('w5'), w6: node('w6') } as never } })
  await r.worker.emit('workspace.removed', { workspaceId: 'w5', kind: 'worktree', path: '/home/u/w5' })
  await waitFor(() => Object.keys(r.host.data().storage.topology as object).length === 1)
  assert.deepEqual(Object.keys(r.host.data().storage.topology as object), ['w6'])
  await finish(r)
})

test(`${REMOVED} 被移除 workspace 派出的 worker 查不到上層，因此不再沿用它的帳號 — 上層被移除後 worker 改用預設`, async () => {
  const r = await mount(
    { claudeBindings: { '/home/u/.orca/bots/pm': 'c@x.com' } },
    {
      known: [
        { id: 'w2', path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot' },
        { id: 'bot', path: '/home/u/.orca/bots/pm', name: 'PM bot' }
      ]
    }
  )
  await r.worker.emit('workspace.removed', { workspaceId: 'bot', kind: 'folder', path: '/home/u/.orca/bots/pm' })
  const { decision } = await fireHook(r.worker, { agent: 'claude', workspaceId: 'w2', workspaceKind: 'worktree', command: 'claude', env: {} })
  assert.equal(decision.kind, 'continue')
  if (decision.kind === 'continue') assert.equal(decision.event.command, 'claude')
  await finish(r)
})

// ---------------------------------------------------------------- 切換聚焦workspace

const FOCUS_BOX: BoxOptions = { claudeBindings: { '/home/u/DEV/client': 'work@example.com' } }
const FOCUS_HOST: RouterHost = {
  known: [
    { id: 'w1', path: '/home/u/DEV/client', name: 'client' },
    { id: 'w3', path: '/srv/nowhere', name: 'x' }
  ],
  storage: { bindings: { codex: { '/home/u/DEV/client': 'client@example.com' } } }
}

test(`${FOCUS} 聚焦的 workspace 在其他主機時狀態列顯示「帳號：由遠端決定」— 遠端 workspace 的狀態列`, async () => {
  const r = await mount(FOCUS_BOX, { ...FOCUS_HOST, workspaces: [{ id: 'rw1', kind: 'folder', name: '行銷 bot', path: '/home/u/.orca/bots/seo', branch: null, hostId: 'runtime:abc' }] })
  const bar = await focus(r, 'rw1')
  assert.deepEqual({ text: bar.text, tone: bar.tone }, { text: '帳號：由遠端決定', tone: 'warning' })
  assert.match(bar.tooltip, /也安裝並核准 Agent Account Router/)
  await finish(r)
})

for (const [ws, text, tone] of [
  ['w1', 'Claude Code: work · Codex: client', 'accent'],
  ['w3', '帳號：預設', 'neutral']
] as const) {
  test(`${FOCUS} 狀態列文字：有綁定顯示「<agent>: <email @ 前面>」，任一有綁定為 accent — ${ws}`, async () => {
    const r = await mount(FOCUS_BOX, FOCUS_HOST)
    const bar = await focus(r, ws)
    assert.deepEqual({ text: bar.text, tone: bar.tone }, { text, tone })
    await finish(r)
  })
}

test(`${FOCUS} 狀態列文字：DeepSeek 顯示「<agent>: DeepSeek」、neutral — DeepSeek 規則的狀態列`, async () => {
  const r = await mount({ ...FOCUS_BOX, routerScript: 'ok', files: { '/home/u/.config/claude-router/deepseek-paths': '/srv/nowhere\n' } }, FOCUS_HOST)
  const bar = await focus(r, 'w3')
  assert.deepEqual({ text: bar.text, tone: bar.tone }, { text: 'Claude Code: DeepSeek', tone: 'neutral' })
  await finish(r)
})

test(`${FOCUS} 狀態列提示每種支援的 agent 一行 — 狀態列提示`, async () => {
  const r = await mount(FOCUS_BOX, { ...FOCUS_HOST, storage: {} })
  const bar = await focus(r, 'w1')
  assert.equal(bar.tooltip, 'Claude Code：work@example.com（直接綁定此目錄）\nCodex：預設（Orca 預設帳號輪替）')
  await finish(r)
})

test(`${FOCUS} 沒有聚焦的 workspace 時狀態列顯示「帳號：預設」— 沒有聚焦`, async () => {
  const r = await mount(FOCUS_BOX, FOCUS_HOST)
  const bar = await focus(r, null)
  assert.deepEqual({ text: bar.text, tone: bar.tone }, { text: '帳號：預設', tone: 'neutral' })
  await finish(r)
})

// ---------------------------------------------------------------- Q8: run support survives a restart

const START = '[orca-events/啟用plugin]'
/** `ccswap codex --help` never answers: the background detection is still running. */
const DETECTING: BoxOptions = { commands: [{ match: 'ccswap codex --help', hang: true }] }
const supportOf = (s: { providers: { id: string; supported: boolean }[] }) => Object.fromEntries(s.providers.map((p) => [p.id, p.supported]))

test(`${START} run 支援度每次偵測完就存進 storage；啟用時先載入上次的結果 — 啟用時載入上次的 run 支援度`, async () => {
  const r = await mount(DETECTING, { storage: { runSupport: { claude: true, codex: true, agy: false } } })
  const s = await r.worker.request('state.get', { workspaceId: null })
  assert.deepEqual(supportOf(s), { claude: true, codex: true, agy: false })
  await finish(r)
})

for (const [name, stored] of [
  ['不是物件', 'x'],
  ['缺欄位', { claude: true, codex: true }],
  ['欄位不是 boolean', { claude: true, codex: 'yes', agy: false }]
] as const) {
  test(`${START} run 支援度每次偵測完就存進 storage；啟用時先載入上次的結果 — storage 的值${name}時用預設`, async () => {
    const r = await mount(DETECTING, { storage: { runSupport: stored as never } })
    const s = await r.worker.request('state.get', { workspaceId: null })
    assert.deepEqual(supportOf(s), { claude: true, codex: false, agy: false })
    await finish(r)
  })
}

test(`${START} run 支援度每次偵測完就存進 storage；背景偵測完成後再更新 — 偵測結果寫回 storage`, async () => {
  const r = await mount({ runSupport: { agy: true } }, { storage: { runSupport: { claude: true, codex: false, agy: false } } })
  await waitFor(() => JSON.stringify(r.host.data().storage.runSupport) === JSON.stringify({ claude: true, codex: true, agy: true }))
  const s = await r.worker.request('state.get', { workspaceId: null })
  assert.deepEqual(supportOf(s), { claude: true, codex: true, agy: true })
  await finish(r)
})

test(`${START} run 支援度每次偵測完就存進 storage — 從未偵測過時也寫入`, async () => {
  const r = await mount()
  await waitFor(() => JSON.stringify(r.host.data().storage.runSupport) === JSON.stringify({ claude: true, codex: true, agy: false }))
  await finish(r)
})

test(`${START} run 支援度每次偵測完就存進 storage — 沒有 ccswap 時沒有偵測，上次的結果保留`, async () => {
  const last = { claude: true, codex: true, agy: false }
  const r = await mount({ ccswap: false }, { storage: { runSupport: last } })
  assert.deepEqual(r.host.data().storage.runSupport, last)
  await finish(r)
})

// ---------------------------------------------------------------- Q19: the 30 s re-read updates the status bar when it changed

const NOAUTO_ENV = { HOME: '/home/u', PATH: '/usr/local/bin:/usr/bin:/bin', AGENT_ACCOUNT_ROUTER_NO_AUTOSETUP: '1' }
const RULE_Q19 = '每 30 秒重讀本機設定後，聚焦 workspace 的狀態列內容若有改變就更新'
const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))
/** A `ccswap map work@example.com /home/u/DEV/client` made outside Orca. */
const mapOutside = (r: Router) => (r.machine.files[MAPPINGS] = mappingsJson({ '/home/u/DEV/client': 'work@example.com' }))

for (const [change, called] of [
  ['使用者在 Orca 外執行了 "ccswap map work@example.com /home/u/DEV/client"', true],
  ['綁定沒有任何改變', false]
] as const) {
  test(`${FOCUS} ${RULE_Q19} — ${change}：statusBar.update ${called ? '有' : '沒有'}被呼叫`, async () => {
    const r = await mount({ env: NOAUTO_ENV }, { ...FOCUS_HOST, storage: {} })
    assert.equal((await focus(r, 'w1')).text, '帳號：預設')
    const before = statusCalls(r).length
    if (called) mapOutside(r)
    r.machine.timers.fire(30_000)
    if (called) {
      await waitFor(() => statusCalls(r).length === before + 1)
      assert.equal(statusCalls(r).at(-1)!.text, 'Claude Code: work')
    }
    await pause()
    assert.equal(statusCalls(r).length, before + (called ? 1 : 0))
    await finish(r)
  })
}

test(`${FOCUS} ${RULE_Q19} — statusBar.update 失敗後，下一次定時重讀仍會再試（失敗不算已更新）`, async () => {
  let failNext = false
  const r = await mount(
    { env: NOAUTO_ENV },
    {
      ...FOCUS_HOST,
      storage: {},
      results: {
        'statusBar.update': () => {
          if (!failNext) return { ok: true }
          failNext = false
          throw hostError('action_failed', 'status bar is busy')
        }
      }
    }
  )
  await focus(r, 'w1')
  const before = statusCalls(r).length
  mapOutside(r)
  failNext = true
  r.machine.timers.fire(30_000)
  await waitFor(() => statusCalls(r).length === before + 1)
  r.machine.timers.fire(30_000)
  await waitFor(() => statusCalls(r).length === before + 2)
  assert.equal(statusCalls(r).at(-1)!.text, 'Claude Code: work')
  // Now it is shown: the next re-read leaves it alone.
  r.machine.timers.fire(30_000)
  await pause()
  assert.equal(statusCalls(r).length, before + 2)
  await finish(r)
})
