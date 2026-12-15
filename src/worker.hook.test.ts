// 1-A: the agent.launch.before hook, as it behaves today (characterization of the non-pending Rules in
// launch/啟動agent前改寫指令.feature and routing/帳號解析優先序.feature). Everything runs on testkit's fake
// Linux / Windows machine: no ccswap, claude, codex, git or Orca CLI is ever spawned.
import { afterEach, assert, test } from 'orca/testing'
import { finish, fireHook, launches, linuxBox, mappingsJson, mountRouter, routerReady, waitFor, winBox, type BoxOptions, type BoxWorkspace, type FakeMachine, type Router, type RouterHost } from './testkit'

let router: Router | undefined
afterEach(() => router?.close())

const CCSWAP = '/home/u/.local/bin/ccswap'
const MAPPINGS = '/home/u/.local/share/claude-swap/mappings.json'

/** The feature's Background workspaces. */
const WORKSPACES: BoxWorkspace[] = [
  { id: 'w1', path: '/home/u/DEV/client', name: 'client' },
  { id: 'w2', path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot' },
  { id: 'bot', path: '/home/u/.orca/bots/pm', name: 'PM bot' }
]
const BINDINGS = { '/home/u/DEV/client': 'b@x.com', '/home/u/.orca/bots/pm': 'c@x.com', '/home/u/DEV': 'a@x' }
const ACCOUNTS = {
  claude: [{ email: 'b@x.com' }, { email: 'c@x.com' }, { email: 'a@x' }],
  codex: [{ email: 'codex@x.com' }],
  agy: [{ email: 'g@x.com' }]
}
const STORED = { bindings: { codex: { '/home/u/DEV/client': 'codex@x.com' }, agy: { '/home/u/DEV/client': 'g@x.com' } } }

async function mount(box: BoxOptions = {}, host: RouterHost = {}, make = linuxBox): Promise<Router> {
  const m: FakeMachine = make({ accounts: ACCOUNTS, claudeBindings: BINDINGS, ...box })
  router = await mountRouter(m, { known: WORKSPACES, storage: STORED, ...host })
  await routerReady(router)
  return router
}

const launch = (r: Router, agent: string, workspaceId: string | null, command: string, env: Record<string, string> = {}) =>
  fireHook(r.worker, { agent, workspaceId, workspaceKind: workspaceId ? 'worktree' : null, command, env })

function kept(d: Awaited<ReturnType<typeof fireHook>>['decision']): { command: string; env: Record<string, string> } {
  assert.equal(d.kind, 'continue')
  if (d.kind !== 'continue') throw new Error('unreachable')
  return { command: d.event.command, env: d.event.env as Record<string, string> }
}

const GROUP = '[launch/啟動agent前改寫指令]'
const ROUTING = '[routing/帳號解析優先序]'

test(`${GROUP} 不是 ccswap 管理的 agent 照原樣啟動，且不寫啟動紀錄 — opencode`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'opencode', 'w1', 'opencode')
  assert.equal(kept(decision).command, 'opencode')
  assert.deepEqual(await launches(r), [])
  await finish(r)
})

for (const [agent, provider] of [['claude', 'claude'], ['codex', 'codex']] as const) {
  test(`${GROUP} 沒有 workspace 時不改寫也不帶環境變數 — ${agent}`, async () => {
    const r = await mount()
    const { decision } = await launch(r, agent, null, agent)
    const out = kept(decision)
    assert.equal(out.command, agent)
    assert.equal(out.env.CLAUDE_ROUTER_ACCOUNT, undefined)
    const [row] = await launches(r, 1)
    assert.equal(row.provider, provider)
    assert.equal(row.workspaceId, null)
    assert.equal(row.email, null)
    assert.equal(row.source, 'unknown')
    assert.equal(row.detail, '沒有 workspace：照原樣啟動')
    await finish(r)
  })
}

test(`${GROUP} 在其他主機的 workspace 照原樣啟動 — 配對 Orca 主機上的 bot`, async () => {
  const r = await mount(
    {},
    { workspaces: [{ id: 'rw1', kind: 'folder', name: '行銷 bot', path: '/home/u/.orca/bots/seo', branch: null, hostId: 'runtime:abc' }] }
  )
  const { decision } = await launch(r, 'claude', 'rw1', 'claude')
  const out = kept(decision)
  assert.equal(out.command, 'claude')
  assert.equal(out.env.CLAUDE_ROUTER_ACCOUNT, undefined)
  const [row] = await launches(r, 1)
  assert.deepEqual(
    { provider: row.provider, workspaceId: row.workspaceId, name: row.name, email: row.email, source: row.source, detail: row.detail },
    { provider: 'claude', workspaceId: 'rw1', name: '行銷 bot', email: null, source: 'unknown', detail: '在遠端 Orca 主機：照原樣啟動，帳號由那台的 plugin 決定' }
  )
  await finish(r)
})

test(`${GROUP} topology 都查不到 workspace 路徑時照原樣啟動 — 未知 workspace（現行：只查 topology）`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'claude', 'ghost', 'claude')
  assert.equal(kept(decision).command, 'claude')
  const [row] = await launches(r, 1)
  assert.equal(row.workspaceId, 'ghost')
  assert.equal(row.email, null)
  assert.equal(row.source, 'unknown')
  assert.equal(row.detail, '查不到 workspace：照原樣啟動')
  await finish(r)
})

test(`${GROUP} 每次啟動 Claude 前重讀 mappings.json — Orca 外 ccswap map 後下一次啟動就生效`, async () => {
  const r = await mount()
  // Before: /home/u/orca/ws/goby has no binding of its own; it inherits the bot's c@x.com.
  assert.equal(kept((await launch(r, 'claude', 'w2', 'claude')).decision).command, `${CCSWAP} run c@x.com --`)
  r.machine.files[MAPPINGS] = mappingsJson({ ...BINDINGS, '/home/u/orca/ws/goby': 'b@x.com' })
  const { decision } = await launch(r, 'claude', 'w2', 'claude')
  assert.equal(kept(decision).command, `${CCSWAP} run b@x.com --`)
  await finish(r)
})

test(`${GROUP} 有綁定帳號且可改寫時以改寫後的指令啟動 — Claude 直接綁定帶三個 CLAUDE_ROUTER 變數`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'claude', 'w1', 'claude --model opus')
  const out = kept(decision)
  assert.equal(out.command, `${CCSWAP} run b@x.com -- --model opus`)
  assert.equal(out.env.CLAUDE_ROUTER_ACCOUNT, 'b@x.com')
  assert.equal(out.env.CLAUDE_ROUTER_VIA, '直接綁定此目錄')
  assert.equal(out.env.CLAUDE_ROUTER_INNER, '1')
  const [row] = await launches(r, 1)
  assert.deepEqual(
    { provider: row.provider, workspaceId: row.workspaceId, name: row.name, email: row.email, source: row.source, detail: row.detail },
    { provider: 'claude', workspaceId: 'w1', name: 'client', email: 'b@x.com', source: 'direct', detail: '直接綁定此目錄' }
  )
  await finish(r)
})

test(`${GROUP} 有綁定帳號且可改寫時以改寫後的指令啟動 — Codex 不帶 CLAUDE_ROUTER 變數`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'codex', 'w1', 'codex --yolo')
  const out = kept(decision)
  assert.equal(out.command, `env -u CODEX_HOME ${CCSWAP} codex run codex@x.com -- --yolo`)
  assert.equal(out.env.CLAUDE_ROUTER_ACCOUNT, undefined)
  const [row] = await launches(r, 1)
  assert.deepEqual(
    { provider: row.provider, workspaceId: row.workspaceId, email: row.email, source: row.source, detail: row.detail },
    { provider: 'codex', workspaceId: 'w1', email: 'codex@x.com', source: 'direct', detail: '直接綁定此目錄' }
  )
  await finish(r)
})

test(`${GROUP} 有綁定帳號且可改寫時以改寫後的指令啟動 — Antigravity 走 ccswap agy run（支援時）`, async () => {
  const r = await mount({ runSupport: { agy: true } })
  const { decision } = await launch(r, 'antigravity', 'w1', 'agy')
  assert.equal(kept(decision).command, `${CCSWAP} agy run g@x.com --`)
  const [row] = await launches(r, 1)
  assert.equal(row.provider, 'agy')
  assert.equal(row.email, 'g@x.com')
  await finish(r)
})

test(`${GROUP} 有綁定帳號且可改寫時以改寫後的指令啟動 — orchestration 派出的 worker 沿用上層 bot 的帳號`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'claude', 'w2', 'claude')
  assert.equal(kept(decision).command, `${CCSWAP} run c@x.com --`)
  const [row] = await launches(r, 1)
  assert.deepEqual(
    { provider: row.provider, workspaceId: row.workspaceId, email: row.email, source: row.source, detail: row.detail },
    { provider: 'claude', workspaceId: 'w2', email: 'c@x.com', source: 'inherited', detail: '沿用上層 workspace「PM bot」（/home/u/.orca/bots/pm）' }
  )
  await finish(r)
})

for (const [id, path, source, detail] of [
  ['d1', '/home/u/DEV/x', 'deepseek', 'DeepSeek 規則（path:/home/u/DEV/x）'],
  ['n1', '/srv/nowhere', 'default', 'Orca 預設帳號輪替']
] as const) {
  test(`${GROUP} 來源是 DeepSeek 或預設時照原樣啟動 — ${source}`, async () => {
    const r = await mount(
      { routerScript: 'ok', files: { '/home/u/.config/claude-router/deepseek-paths': '/home/u/DEV/x\n' } },
      { known: [...WORKSPACES, { id, path, name: 'n' }] }
    )
    const { decision } = await launch(r, 'claude', id, 'claude')
    const out = kept(decision)
    assert.equal(out.command, 'claude')
    assert.equal(out.env.CLAUDE_ROUTER_ACCOUNT, undefined)
    const [row] = await launches(r, 1)
    assert.deepEqual({ email: row.email, source: row.source, detail: row.detail }, { email: null, source, detail })
    await finish(r)
  })
}

test(`${GROUP} 有綁定帳號但指令格式不認得時不改寫 — Claude 仍帶帳號環境變數但不帶 INNER`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'claude', 'w1', 'FOO=1 claude')
  const out = kept(decision)
  assert.equal(out.command, 'FOO=1 claude')
  assert.equal(out.env.CLAUDE_ROUTER_ACCOUNT, 'b@x.com')
  assert.equal(out.env.CLAUDE_ROUTER_VIA, '直接綁定此目錄')
  assert.equal(out.env.CLAUDE_ROUTER_INNER, undefined)
  const [row] = await launches(r, 1)
  assert.deepEqual({ email: row.email, source: row.source, detail: row.detail }, { email: 'b@x.com', source: 'direct', detail: '直接綁定此目錄（啟動指令格式不認得，未套用）' })
  await finish(r)
})

test(`${GROUP} 有綁定帳號但指令格式不認得時不改寫 — Codex 紀錄不記帳號`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'codex', 'w1', 'FOO=1 codex')
  assert.equal(kept(decision).command, 'FOO=1 codex')
  const [row] = await launches(r, 1)
  assert.deepEqual({ provider: row.provider, email: row.email, source: row.source, detail: row.detail }, { provider: 'codex', email: null, source: 'direct', detail: '直接綁定此目錄（啟動指令格式不認得，未套用）' })
  await finish(r)
})

test(`${GROUP} ccswap 不支援該 agent 的 run 時不改寫並註明 — ccswap 不支援 codex run`, async () => {
  const r = await mount({ runSupport: { codex: false } })
  const { decision } = await launch(r, 'codex', 'w1', 'codex')
  assert.equal(kept(decision).command, 'codex')
  const [row] = await launches(r, 1)
  assert.deepEqual({ provider: row.provider, email: row.email, source: row.source, detail: row.detail }, { provider: 'codex', email: null, source: 'direct', detail: '直接綁定此目錄（ccswap 無法替此 agent 指定帳號，未套用）' })
  await finish(r)
})

test(`${GROUP} 沒有 ccswap 時不改寫並註明 — Claude 綁定仍在 mappings.json`, async () => {
  const r = await mount({ ccswap: false })
  const { decision } = await launch(r, 'claude', 'w1', 'claude')
  const out = kept(decision)
  assert.equal(out.command, 'claude')
  // The router script (if any) can still honour the account.
  assert.equal(out.env.CLAUDE_ROUTER_ACCOUNT, 'b@x.com')
  const [row] = await launches(r, 1)
  assert.equal(row.detail, '直接綁定此目錄（ccswap 無法替此 agent 指定帳號，未套用）')
  await finish(r)
})

test(`${GROUP} Windows 上改寫用 Windows 引號規則，Codex 不加 env -u — Windows 上的 Codex`, async () => {
  const r = await mount({ claudeBindings: BINDINGS }, {}, winBox)
  const { decision } = await launch(r, 'codex', 'w1', 'codex')
  assert.equal(kept(decision).command, 'C:\\Users\\me\\.local\\bin\\ccswap.exe codex run codex@x.com --')
  await finish(r)
})

test(`${GROUP} 啟動紀錄最新在前、最多 50 筆，寫入後通知面板 — 第 51 筆擠掉最舊的`, async () => {
  const old = Array.from({ length: 50 }, (_, i) => ({ at: i, provider: 'claude', workspaceId: `old${i}`, name: null, email: null, source: 'default', detail: 'x' }))
  const r = await mount({}, { storage: { ...STORED, launches: old as never } })
  await launch(r, 'claude', 'w1', 'claude')
  await waitFor(() => r.worker.posts.some((p) => p.event === 'state.changed'))
  const list = await launches(r)
  assert.equal(list.length, 50)
  assert.equal(list[0].workspaceId, 'w1')
  assert.equal(list[1].workspaceId, 'old0')
  assert.equal(list[49].workspaceId, 'old48')
  await finish(r)
})

test(`${GROUP} 啟動紀錄的寫入依序進行 — 同一個 tick 啟動 3 個 agent，3 筆都留下`, async () => {
  const r = await mount()
  const posted = () => r.worker.posts.filter((p) => p.event === 'state.changed').length
  const before = posted()
  await Promise.all([launch(r, 'claude', 'w1', 'claude'), launch(r, 'claude', 'w2', 'claude'), launch(r, 'claude', 'bot', 'claude')])
  // Every write posts state.changed once it is stored: three posts mean all three writes are done.
  await waitFor(() => posted() >= before + 3)
  const list = await launches(r)
  assert.equal(list.length, 3)
  assert.deepEqual(list.map((x) => x.workspaceId).sort(), ['bot', 'w1', 'w2'])
  await finish(r)
})

test(`${GROUP} 綁定只影響之後啟動的 agent — 改綁定後新啟動用新帳號`, async () => {
  const r = await mount()
  r.machine.script({
    match: 'ccswap map c@x.com /home/u/DEV/client',
    respond: () => {
      r.machine.files[MAPPINGS] = mappingsJson({ ...BINDINGS, '/home/u/DEV/client': 'c@x.com' })
    }
  })
  const first = kept((await launch(r, 'claude', 'w1', 'claude')).decision)
  assert.equal(first.command, `${CCSWAP} run b@x.com --`)
  await r.worker.request('bind', { workspaceId: 'w1', provider: 'claude', path: '/home/u/DEV/client', email: 'c@x.com' })
  // The command already handed out is a plain string: nothing changes it afterwards.
  assert.equal(first.command, `${CCSWAP} run b@x.com --`)
  assert.equal(kept((await launch(r, 'claude', 'w1', 'claude')).decision).command, `${CCSWAP} run c@x.com --`)
  await finish(r)
})

// ---------------------------------------------------------------- routing/帳號解析優先序 through the hook

const chain = (...paths: string[]): BoxWorkspace[] =>
  paths.map((path, i) => ({ id: `p${i}`, path, name: `p${i}`, parent: i + 1 < paths.length ? `id:p${i + 1}` : null }))

test(`${ROUTING} DeepSeek 規則只看 workspace 自己，不傳給派出的 worker — bot 本身 DeepSeek、worker 沿用 bot 綁定`, async () => {
  const r = await mount({
    routerScript: 'ok',
    files: { '/home/u/.config/claude-router/deepseek-bots': 'PM bot\n', '/home/u/.orca/bots/pm/bot.json': JSON.stringify({ name: 'PM bot' }) }
  })
  const worker = await launch(r, 'claude', 'w2', 'claude')
  assert.equal(kept(worker.decision).command, `${CCSWAP} run c@x.com --`)
  const bot = await launch(r, 'claude', 'bot', 'claude')
  assert.equal(kept(bot.decision).command, 'claude')
  const [botRow, workerRow] = await launches(r, 2)
  assert.equal(botRow.source, 'deepseek')
  assert.equal(workerRow.source, 'inherited')
  assert.equal(workerRow.email, 'c@x.com')
  await finish(r)
})

test(`${ROUTING} 自己沒有綁定時沿用最近有綁定的上層，最多往上看 3 層 — 第 3 層有綁定會沿用、第 4 層不會`, async () => {
  const r = await mount({}, { known: chain('/z', '/a', '/b', '/c', '/home/u/DEV') })
  const { decision } = await launch(r, 'claude', 'p0', 'claude')
  assert.equal(kept(decision).command, 'claude')
  const [row] = await launches(r, 1)
  assert.deepEqual({ source: row.source, email: row.email }, { source: 'default', email: null })
  await r.close()

  const r2 = await mount({}, { known: chain('/z', '/a', '/b', '/home/u/DEV') })
  const { decision: d2 } = await launch(r2, 'claude', 'p0', 'claude')
  assert.equal(kept(d2).command, `${CCSWAP} run a@x --`)
  const [row2] = await launches(r2, 1)
  assert.equal(row2.source, 'inherited')
  await finish(r2)
})

test(`${ROUTING} 綁定與上層沿用都只看同一種 agent 的綁定 — 上層只綁了 Claude 時 Codex worker 用預設`, async () => {
  const r = await mount()
  const { decision } = await launch(r, 'codex', 'w2', 'codex')
  assert.equal(kept(decision).command, 'codex')
  const [row] = await launches(r, 1)
  assert.deepEqual({ provider: row.provider, source: row.source, email: row.email }, { provider: 'codex', source: 'default', email: null })
  await finish(r)
})

// ---------------------------------------------------------------- Q3: DeepSeek only with a router script

for (const [script, command, source, detail] of [
  ['none', `${CCSWAP} run b@x.com --`, 'direct', '直接綁定此目錄'],
  ['outdated', 'claude', 'deepseek', 'DeepSeek 規則（path:/home/u/DEV/client）']
] as const) {
  test(`${GROUP} 沒有路由器腳本時 DeepSeek 規則不生效，照綁定改寫 — 路由器腳本 ${script}`, async () => {
    const r = await mount({ routerScript: script, files: { '/home/u/.config/claude-router/deepseek-paths': '/home/u/DEV/client\n' } })
    const { decision } = await launch(r, 'claude', 'w1', 'claude')
    assert.equal(kept(decision).command, command)
    const [row] = await launches(r, 1)
    assert.deepEqual(
      { provider: row.provider, email: row.email, source: row.source, detail: row.detail },
      { provider: 'claude', email: source === 'direct' ? 'b@x.com' : null, source, detail }
    )
    await finish(r)
  })
}

// ---------------------------------------------------------------- Q5: a stale account still rewrites, with a warning

for (const [state, accounts, detail] of [
  ['不存在', [{ email: 'c@x.com' }, { email: 'a@x' }], '直接綁定此目錄（警告：ccswap 沒有此帳號）'],
  ['需重新登入', [{ email: 'b@x.com', needsRelogin: true }, { email: 'c@x.com' }, { email: 'a@x' }], '直接綁定此目錄（警告：此帳號需要重新登入）']
] as const) {
  test(`${GROUP} 綁定帳號已不在 ccswap 或需要重新登入時仍照綁定改寫，啟動紀錄附加警告 — ${state}`, async () => {
    const r = await mount({ accounts: { ...ACCOUNTS, claude: [...accounts] } })
    const { decision } = await launch(r, 'claude', 'w1', 'claude')
    const out = kept(decision)
    assert.equal(out.command, `${CCSWAP} run b@x.com --`)
    // ASM-6: the warning is for the launch log only, not for a router script.
    assert.equal(out.env.CLAUDE_ROUTER_VIA, '直接綁定此目錄')
    const [row] = await launches(r, 1)
    assert.deepEqual({ provider: row.provider, email: row.email, source: row.source, detail: row.detail }, { provider: 'claude', email: 'b@x.com', source: 'direct', detail })
    await finish(r)
  })
}

test(`${GROUP} 綁定帳號已不在 ccswap 時警告附在未套用原因之前 — 沒有 codex run 的失效 Codex 帳號`, async () => {
  const r = await mount({ runSupport: { codex: false }, accounts: { ...ACCOUNTS, codex: [] } })
  const { decision } = await launch(r, 'codex', 'w1', 'codex')
  assert.equal(kept(decision).command, 'codex')
  const [row] = await launches(r, 1)
  assert.equal(row.detail, '直接綁定此目錄（警告：ccswap 沒有此帳號）（ccswap 無法替此 agent 指定帳號，未套用）')
  await finish(r)
})

test(`${GROUP} 綁定帳號已不在 ccswap 時附加警告 — ccswap 帳號清單還沒讀到時不警告（ASM-5）`, async () => {
  // No sequence.json, and `ccswap list` has not answered: nothing is known about the accounts yet.
  const r = await mount({ sequence: false, commands: [{ match: 'ccswap list --json', hang: true }] })
  const claude = kept((await launch(r, 'claude', 'w1', 'claude')).decision)
  assert.equal(claude.command, `${CCSWAP} run b@x.com --`)
  await launch(r, 'codex', 'w1', 'codex')
  const [codexRow, claudeRow] = await launches(r, 2)
  assert.equal(claudeRow.detail, '直接綁定此目錄')
  assert.ok(!codexRow.detail.includes('警告'), codexRow.detail)
  await finish(r)
})

// ---------------------------------------------------------------- Q8: run support from the last detection

for (const [name, stored, command] of [
  ['storage 記錄 Codex 支援', { claude: true, codex: true, agy: false }, `env -u CODEX_HOME ${CCSWAP} codex run codex@x.com --`],
  ['從未偵測過（預設 Codex 不支援）', undefined, 'codex']
] as const) {
  test(`${GROUP} 剛啟用、背景的 run 支援度偵測還沒完成時，沿用 storage 裡上次偵測的結果 — ${name}`, async () => {
    const r = await mount(
      { commands: [{ match: 'ccswap codex --help', hang: true }] },
      { storage: { ...STORED, ...(stored ? { runSupport: stored } : {}) } }
    )
    const { decision } = await launch(r, 'codex', 'w1', 'codex')
    assert.equal(kept(decision).command, command)
    await finish(r)
  })
}

// ---------------------------------------------------------------- Q9: Windows drops CODEX_HOME in the hook

const ORCA_CODEX_HOME = 'C:\\Users\\me\\.orca\\codex-1'
for (const [name, make, command, expected, codexHome] of [
  ['Windows 上 Codex 改寫後不帶 CODEX_HOME', winBox, 'codex', 'C:\\Users\\me\\.local\\bin\\ccswap.exe codex run codex@x.com --', undefined],
  ['POSIX 由 env -u 負責，環境變數照原樣（對照）', linuxBox, 'codex', `env -u CODEX_HOME ${CCSWAP} codex run codex@x.com --`, ORCA_CODEX_HOME],
  ['Windows 上指令格式不認得、沒有改寫時環境變數照原樣（對照）', winBox, 'FOO=1 codex', 'FOO=1 codex', ORCA_CODEX_HOME]
] as const) {
  test(`${GROUP} Windows 上改寫 Codex 時，hook 從啟動環境變數移除 CODEX_HOME — ${name}`, async () => {
    const r = await mount({}, {}, make)
    const { decision } = await launch(r, 'codex', 'w1', command, { CODEX_HOME: ORCA_CODEX_HOME, OTHER: '1' })
    const out = kept(decision)
    assert.equal(out.command, expected)
    assert.equal(out.env.CODEX_HOME, codexHome)
    assert.equal(out.env.OTHER, '1')
    await finish(r)
  })
}

// ---------------------------------------------------------------- Q10: same path on this machine and on another host

const ROUTE_REMOTE = '[routing/遠端workspace判定]'
test(`${ROUTE_REMOTE} 只靠路徑後綴命中時要再消歧 — 本機也有同路徑的 workspace 時 hook 照本機綁定改寫`, async () => {
  const SEO = '/home/u/.orca/bots/seo'
  const LOCAL_ID = `localrepo::${SEO}`
  const r = await mount(
    { claudeBindings: { ...BINDINGS, [SEO]: 'b@x.com' } },
    {
      known: [...WORKSPACES, { id: LOCAL_ID, path: SEO, name: 'seo' }],
      workspaces: [
        { id: 'c', kind: 'folder', name: '行銷 bot', path: SEO, branch: null, hostId: 'runtime:abc' },
        { id: LOCAL_ID, kind: 'worktree', name: 'seo', path: SEO, branch: 'main', hostId: 'local' }
      ]
    }
  )
  const { decision } = await launch(r, 'claude', LOCAL_ID, 'claude')
  assert.equal(kept(decision).command, `${CCSWAP} run b@x.com --`)
  const [row] = await launches(r, 1)
  assert.deepEqual({ workspaceId: row.workspaceId, source: row.source, email: row.email }, { workspaceId: LOCAL_ID, source: 'direct', email: 'b@x.com' })
  // The remote one is still remote.
  assert.equal(kept((await launch(r, 'claude', 'c', 'claude')).decision).command, 'claude')
  await finish(r)
})

// ---------------------------------------------------------------- Q2: workspace.list fills in the path without an Orca CLI

type ListRow = NonNullable<RouterHost['workspaces']>[number]
const listed = (id: string, name: string, path: string, hostId: string | null = 'local'): ListRow => ({ id, kind: 'worktree', name, path, branch: null, hostId })

test(`${GROUP} 找不到 Orca CLI、topology 也沒有記錄時，用 workspace.list 的 path 補上 — 沒有 Orca CLI 時直接綁定的目錄仍以綁定帳號啟動`, async () => {
  const r = await mount({}, { workspaces: [listed('w7', 'new', '/home/u/DEV/client')] })
  const { decision } = await launch(r, 'claude', 'w7', 'claude')
  assert.equal(kept(decision).command, `${CCSWAP} run b@x.com --`)
  const [row] = await launches(r, 1)
  assert.deepEqual(
    { provider: row.provider, workspaceId: row.workspaceId, email: row.email, source: row.source, detail: row.detail },
    { provider: 'claude', workspaceId: 'w7', email: 'b@x.com', source: 'direct', detail: '直接綁定此目錄' }
  )
  await finish(r)
})

test(`${GROUP} 找不到 Orca CLI、topology 也沒有記錄時，用 workspace.list 的 path 補上 — 沒有 Orca CLI 時派出的 worker 無法沿用上層`, async () => {
  const r = await mount({}, { workspaces: [listed('w8', 'goby', '/home/u/orca/ws/fresh')] })
  const { decision } = await launch(r, 'claude', 'w8', 'claude')
  assert.equal(kept(decision).command, 'claude')
  const [row] = await launches(r, 1)
  assert.deepEqual({ provider: row.provider, workspaceId: row.workspaceId, source: row.source }, { provider: 'claude', workspaceId: 'w8', source: 'default' })
  await finish(r)
})

test(`${GROUP} 找不到 Orca CLI、topology 也沒有記錄時，用 workspace.list 的 path 補上 — 補上的路徑仍查 git 取得原 repo（專案綁定生效）`, async () => {
  const r = await mount(
    { gitRoots: { '/home/u/orca/ws/fresh': '/home/u/DEV/client' } },
    { workspaces: [listed('w10', 'fresh', '/home/u/orca/ws/fresh')] }
  )
  const { decision } = await launch(r, 'claude', 'repo::/home/u/orca/ws/fresh', 'claude')
  assert.equal(kept(decision).command, `${CCSWAP} run b@x.com --`)
  const [row] = await launches(r, 1)
  assert.equal(row.source, 'project')
  await finish(r)
})

test(`${GROUP} 找不到 Orca CLI、topology 也沒有記錄時，用 workspace.list 的 path 補上 — 其他主機的列不拿來補（ASM-2）`, async () => {
  // `other::/home/u/DEV/client` is not the ssh one (another repo id), and a remote path means nothing here.
  const r = await mount({}, { workspaces: [listed('repo::/home/u/DEV/client', 'x', '/home/u/DEV/client', 'ssh:devbox')] })
  const { decision } = await launch(r, 'claude', 'other::/home/u/DEV/client', 'claude')
  assert.equal(kept(decision).command, 'claude')
  const [row] = await launches(r, 1)
  assert.equal(row.detail, '查不到 workspace：照原樣啟動')
  await finish(r)
})

test(`${GROUP} 找不到 Orca CLI、topology 也沒有記錄時，用 workspace.list 的 path 補上 — 補上的節點不寫進 topology，之後 Orca CLI 查得到時仍會查上層（R7）`, async () => {
  // The CLI does not know w7 at first (ASM-1: a failed lookup falls back too), then does, with a parent.
  let known = false
  const r = await mount(
    {
      orcaCli: true,
      workspaces: WORKSPACES,
      commands: [
        {
          match: 'orca-ide worktree show --worktree id:w7 --json',
          respond: () =>
            known
              ? { stdout: JSON.stringify({ result: { worktree: { id: 'w7', path: '/home/u/orca/ws/w7', displayName: 'w7', parent: { selector: 'id:bot' } } } }) }
              : { code: 1, stderr: 'worktree not found: id:w7' }
        }
      ]
    },
    { workspaces: [listed('w7', 'w7', '/home/u/orca/ws/w7')] }
  )
  assert.equal(kept((await launch(r, 'claude', 'w7', 'claude')).decision).command, 'claude')
  assert.equal((await launches(r, 1))[0].source, 'default')
  await new Promise((resolve) => setTimeout(resolve, 20))
  const topology = r.host.data().storage.topology as Record<string, unknown> | undefined
  assert.ok(!topology || !('w7' in topology || 'id:w7' in topology), 'the workspace.list node is not saved')
  known = true
  assert.equal(kept((await launch(r, 'claude', 'w7', 'claude')).decision).command, `${CCSWAP} run c@x.com --`)
  assert.equal((await launches(r, 2))[0].source, 'inherited')
  await finish(r)
})
