// 1-E: `state.get` and `refresh`, as they behave today (characterization of the non-pending Rules in
// panel/查看帳號路由狀態.feature and panel/重新整理.feature). Fake machine only.
import { afterEach, assert, test } from 'orca/testing'
import { ccswapListJson, finish, linuxBox, mountRouter, routerReady, waitFor, type BoxAccounts, type BoxOptions, type Router, type RouterHost } from './testkit'
import type { RouterState } from './protocol'

let router: Router | undefined
afterEach(() => router?.close())

const HOME = '/home/me'
const ACCOUNTS: BoxAccounts = {
  claude: [{ email: 'me@example.com' }, { email: 'work@example.com', needsRelogin: true }, { email: 'team@example.com' }],
  codex: [{ email: 'me@example.com' }, { email: 'client@example.com' }]
}
const NOAUTO = { HOME, PATH: '/usr/local/bin:/usr/bin:/bin', AGENT_ACCOUNT_ROUTER_NO_AUTOSETUP: '1' }
/** The feature's Background. */
const BOX: BoxOptions = {
  home: HOME,
  env: NOAUTO,
  accounts: ACCOUNTS,
  files: { [`${HOME}/.orca/bots/ui/bot.json`]: JSON.stringify({ name: 'UI 主管' }) },
  claudeBindings: { [`${HOME}/.orca/bots/ui`]: 'team@example.com', [`${HOME}/DEV`]: 'me@example.com' }
}
const HOST: RouterHost = { storage: { bindings: { codex: { [`${HOME}/DEV/site`]: 'client@example.com' } } } }

async function mount(box: BoxOptions = {}, host: RouterHost = {}): Promise<Router> {
  router = await mountRouter(linuxBox({ ...BOX, ...box }), { ...HOST, ...host, storage: { ...HOST.storage, ...host.storage } })
  await routerReady(router)
  return router
}
const get = (r: Router, workspaceId: string | null = null) => r.worker.request('state.get', { workspaceId }) as Promise<RouterState>
const provider = (s: RouterState, id: string) => s.providers.find((p) => p.id === id)!

const GROUP = '[panel/查看帳號路由狀態]'
const REFRESH = '[panel/重新整理]'

test(`${GROUP} 查看狀態時在背景觸發自動設定，不等它完成就回傳 — 自動設定需要 10 秒`, async () => {
  const r = await mount({ ccswap: false, env: { HOME, PATH: '/usr/local/bin:/usr/bin:/bin' }, bins: [`${HOME}/.local/bin/uv`] })
  r.machine.script({ match: 'uv tool install ccswap', hang: true })
  const s = await get(r)
  assert.equal(s.setup.ccswap, null)
  await waitFor(() => r.machine.calls.some((c) => c.line === 'uv tool install ccswap'))
  assert.equal(typeof r.host.data().storage.autoInstallAt, 'number')
  assert.equal((await get(r)).setup.job?.status, 'running')
  await finish(r)
})

test(`${GROUP} 沒有聚焦的 workspace 時 workspace 為空並說明 — 未聚焦`, async () => {
  const r = await mount()
  const s = await get(r)
  assert.equal(s.workspace, null)
  assert.equal(s.workspaceNote, '目前沒有聚焦的 workspace')
  await finish(r)
})

test(`${GROUP} 聚焦的 workspace 在其他主機時回傳遠端資訊與說明 — 遠端 workspace`, async () => {
  const r = await mount({}, { workspaces: [{ id: 'rw1', kind: 'folder', name: '行銷 bot', path: '/home/u/.orca/bots/seo', branch: null, hostId: 'runtime:abc' }] })
  const s = await get(r, 'rw1')
  assert.equal(s.workspace, null)
  assert.deepEqual(
    { workspaceId: s.remote?.workspaceId, hostId: s.remote?.hostId, hostLabel: s.remote?.hostLabel, kind: s.remote?.kind },
    { workspaceId: 'rw1', hostId: 'runtime:abc', hostLabel: '遠端 Orca 主機', kind: 'runtime' }
  )
  assert.match(s.workspaceNote ?? '', /也安裝並核准 Agent Account Router/)
  await finish(r)
})

test(`${GROUP} 聚焦的本機 workspace 查不到路徑時說明可能是遠端或 Orca CLI 沒回應 — 查不到的 workspace`, async () => {
  const r = await mount()
  const s = await get(r, 'ghost')
  assert.equal(s.workspace, null)
  assert.match(s.workspaceNote ?? '', /還查不到這個 workspace 的路徑/)
  await finish(r)
})

test(`${GROUP} 本機已知的 workspace 回傳路徑、原 repo 與每種 agent 的目前帳號 — 所在資料夾綁定優先於上層 bot、專案綁定的 Codex 帳號`, async () => {
  const r = await mount(
    {},
    {
      known: [
        { id: 'w9', path: `${HOME}/orca/ws/site/goby`, gitRoot: `${HOME}/DEV/site`, name: 'goby', parent: 'id:ui' },
        { id: 'ui', path: `${HOME}/.orca/bots/ui`, name: 'UI 主管' }
      ]
    }
  )
  const s = await get(r, 'w9')
  assert.deepEqual(s.workspace, { workspaceId: 'w9', name: 'goby', path: `${HOME}/orca/ws/site/goby`, gitRoot: `${HOME}/DEV/site` })
  const rows = s.providers.map((p) => ({ provider: p.id, source: p.current?.source, email: p.current?.email, matchedPath: p.current?.matchedPath, detail: p.current?.detail }))
  assert.deepEqual(rows, [
    { provider: 'claude', source: 'ancestor', email: 'me@example.com', matchedPath: `${HOME}/DEV`, detail: `所在資料夾綁定（${HOME}/DEV，含子目錄）` },
    { provider: 'codex', source: 'project', email: 'client@example.com', matchedPath: `${HOME}/DEV/site`, detail: `專案綁定（原 repo ${HOME}/DEV/site）` },
    { provider: 'agy', source: 'default', email: null, matchedPath: null, detail: 'Orca 預設帳號輪替' }
  ])
  await finish(r)
})

const CODEX_NOTE = 'Codex 的目錄綁定存在 plugin 裡（ccswap 沒有 Codex 的 map）；只對 Orca 啟動的 Codex 生效。'
for (const [name, box, id, supported, note] of [
  ['claude', {}, 'claude', true, null],
  ['codex 支援', {}, 'codex', true, CODEX_NOTE],
  ['codex 不支援', { runSupport: { codex: false } }, 'codex', false, '這版 ccswap 沒有 codex run；請更新 ccswap（ccswap upgrade）。'],
  ['agy', {}, 'agy', false, 'ccswap 目前只能切換 Antigravity 全機共用的登入，沒有「單一程序用指定帳號」的 agy run，所以無法依目錄綁定。ccswap 之後支援時這裡會自動啟用。'],
  ['沒有 ccswap', { ccswap: false }, 'claude', false, null]
] as const) {
  test(`${GROUP} 一律回傳三種 agent，各自標示是否支援與說明 — ${name}`, async () => {
    const r = await mount(box as BoxOptions)
    const s = await get(r)
    assert.deepEqual(s.providers.map((p) => p.id), ['claude', 'codex', 'agy'])
    assert.deepEqual({ supported: provider(s, id).supported, note: provider(s, id).note }, { supported, note })
    await finish(r)
  })
}

test(`${GROUP} 綁定依路徑排序；bot 標示是否有 DeepSeek 規則 — bot 的 DeepSeek 徽章`, async () => {
  const r = await mount({ routerScript: 'ok', files: { ...BOX.files, [`${HOME}/.config/claude-router/deepseek-bots`]: 'UI 主管\n' } })
  const s = await get(r)
  assert.deepEqual(s.bots, [{ slug: 'ui', name: 'UI 主管', path: `${HOME}/.orca/bots/ui`, deepseek: true }])
  assert.deepEqual(provider(s, 'claude').bindings.map((b) => b.path), [`${HOME}/.orca/bots/ui`, `${HOME}/DEV`])
  await finish(r)
})

test(`${GROUP} 專案清單排除隱藏與其他主機的專案並依名稱排序 — 專案清單過濾與排序`, async () => {
  const r = await mount(
    {},
    {
      projects: [
        { id: 'p2', name: 'site', kind: 'git', hostId: 'local', path: `${HOME}/DEV/site`, hidden: false },
        { id: 'p1', name: 'api', kind: 'git', hostId: null, path: `${HOME}/DEV/api`, hidden: false },
        { id: 'p3', name: 'old', kind: 'git', hostId: 'local', path: `${HOME}/DEV/old`, hidden: true },
        { id: 'p4', name: 'remote', kind: 'git', hostId: 'ssh:devbox', path: '/srv/remote', hidden: false }
      ]
    }
  )
  const s = await get(r)
  assert.deepEqual(s.projects, [
    { id: 'p1', name: 'api', path: `${HOME}/DEV/api` },
    { id: 'p2', name: 'site', path: `${HOME}/DEV/site` }
  ])
  await finish(r)
})

for (const [name, box, ready] of [
  ['有 ccswap、5 個帳號', {}, true],
  ['有 ccswap、0 個帳號', { accounts: {} }, false],
  ['沒有 ccswap', { ccswap: false, accounts: {} }, false]
] as const) {
  test(`${GROUP} 設定就緒 = 有 ccswap 且任一 agent 至少有一個帳號 — ${name}`, async () => {
    const r = await mount(box as BoxOptions)
    assert.equal((await get(r)).setup.ready, ready)
    await finish(r)
  })
}

test(`${GROUP} 回傳 Claude Code 預設登入以及它是否已在 ccswap 裡 — 預設登入已在 ccswap`, async () => {
  const r = await mount()
  const { setup } = await get(r)
  assert.deepEqual(
    { claudeFound: setup.claude.found, claudeLoggedIn: setup.claude.loggedIn, claudeEmail: setup.claude.email, currentInCcswap: setup.currentInCcswap },
    { claudeFound: true, claudeLoggedIn: true, claudeEmail: 'me@example.com', currentInCcswap: true }
  )
  await finish(r)
})

test(`${GROUP} Claude 預設登入最多快取 60 秒 — 第二次查看不再執行 claude auth status`, async () => {
  const r = await mount()
  await get(r)
  const n = () => r.machine.calls.filter((c) => c.line.endsWith('auth status --json')).length
  const before = n()
  await get(r)
  assert.equal(n(), before)
  await finish(r)
})

const LIVE = `${HOME}/.local/bin/claude`
const MASTER = `${HOME}/.local/share/claude-router/claude`
const MARK = '#!/bin/sh\n# claude-account-router\n# honours CLAUDE_ROUTER_ACCOUNT\n'
for (const [name, files, state] of [
  ['~/.local/bin/claude 不是路由器腳本', { [LIVE]: '#!/bin/sh\nexec claude "$@"\n' }, 'none'],
  ['路由器腳本不認得 CLAUDE_ROUTER_ACCOUNT', { [LIVE]: '#!/bin/sh\n# claude-account-router (old)\n' }, 'outdated'],
  ['路由器腳本與正本不同', { [LIVE]: MARK, [MASTER]: MARK + '# newer\n' }, 'outdated'],
  ['路由器腳本與正本相同且認得 CLAUDE_ROUTER_ACCOUNT', { [LIVE]: MARK, [MASTER]: MARK }, 'ok']
] as const) {
  test(`${GROUP} 健康檢查回報路由器腳本狀態 — ${name}`, async () => {
    const r = await mount({ files: { ...BOX.files, ...files } })
    assert.equal((await get(r)).health.router, state)
    await finish(r)
  })
}

test(`${GROUP} 健康檢查回報 ccswap 與 Orca CLI 是否存在、已知 workspace 數 — 找不到 Orca CLI`, async () => {
  const r = await mount({}, { known: [{ id: 'w1', path: `${HOME}/DEV`, name: 'dev' }] })
  const h = (await get(r)).health
  assert.deepEqual({ ccswap: h.ccswap, orcaCli: h.orcaCli, orcaCliPath: h.orcaCliPath, known: h.known, scanning: h.scanning }, { ccswap: true, orcaCli: false, orcaCliPath: null, known: 1, scanning: false })
  await finish(r)
})

test(`${GROUP} 健康檢查 — 有 Orca CLI 時回報其路徑`, async () => {
  const r = await mount({ orcaCli: true })
  const h = (await get(r)).health
  assert.equal(h.orcaCli, true)
  assert.equal(h.orcaCliPath, '/opt/Orca/resources/bin/orca-ide')
  await finish(r)
})

// ---------------------------------------------------------------- 重新整理

test(`${REFRESH} 立即重讀本機設定、ccswap 帳號清單與 Claude 登入快取 — 在 Orca 外新增的帳號重新整理後出現`, async () => {
  const r = await mount()
  r.machine.script({ match: 'ccswap list --json', respond: () => ({ stdout: ccswapListJson({ ...ACCOUNTS, claude: [...(ACCOUNTS.claude ?? []), { email: 'new@example.com' }] }) }) })
  assert.ok(!provider(await get(r), 'claude').accounts.some((a) => a.email === 'new@example.com'))
  const s = (await r.worker.request('refresh', { workspaceId: null })) as RouterState
  assert.ok(provider(s, 'claude').accounts.some((a) => a.email === 'new@example.com'))
  await finish(r)
})

test(`${REFRESH} 在背景重新查詢每個未封存 workspace 的上下層，查完存進 storage 並通知面板 — 重新整理觸發全量掃描`, async () => {
  const A = 'repo::/home/me/ws/a'
  const B = 'repo::/home/me/ws/b'
  const r = await mount({
    orcaCli: true,
    workspaces: [
      { id: A, path: '/home/me/ws/a' },
      { id: B, path: '/home/me/ws/b', isArchived: true }
    ]
  })
  const before = r.worker.posts.filter((p) => p.event === 'state.changed').length
  // Slow the listing down so the scan is still running when the answer comes back.
  r.machine.script({ match: 'orca-ide worktree list --json', delayMs: 60, respond: () => ({ stdout: JSON.stringify({ result: { worktrees: [{ id: A, path: '/home/me/ws/a', isArchived: false }, { id: B, path: '/home/me/ws/b', isArchived: true }] } }) }) })
  const s = (await r.worker.request('refresh', { workspaceId: null })) as RouterState
  assert.equal(s.health.scanning, true)
  await waitFor(() => !!(r.host.data().storage.topology as Record<string, unknown> | undefined)?.[A])
  assert.deepEqual(r.machine.calls.filter((c) => c.line.startsWith('orca-ide worktree show')).map((c) => c.args[3]), [`id:${A}`])
  await waitFor(() => r.worker.posts.filter((p) => p.event === 'state.changed').length > before)
  assert.equal((await get(r)).health.scanning, false)
  await finish(r)
})

// ---------------------------------------------------------------- Q3: DeepSeek only with a router script

const ROUTING = '[routing/帳號解析優先序]'
/** routing/帳號解析優先序.feature's Background, on /home/u. */
const ROUTING_BOX: BoxOptions = {
  home: '/home/u',
  env: { HOME: '/home/u', PATH: '/usr/local/bin:/usr/bin:/bin', AGENT_ACCOUNT_ROUTER_NO_AUTOSETUP: '1' },
  accounts: { claude: [{ email: 'a@x' }, { email: 'b@x' }, { email: 'c@x' }] },
  claudeBindings: { '/home/u/DEV': 'a@x', '/home/u/DEV/client': 'b@x', '/home/u/.orca/bots/pm': 'c@x' }
}
const ROUTING_KNOWN = [
  { id: 'cw', path: '/home/u/DEV/client/w', name: 'w' },
  { id: 'pm', path: '/home/u/.orca/bots/pm', name: 'PM bot' }
]
const RULES = {
  path: { '/home/u/.config/claude-router/deepseek-paths': '/home/u/DEV/client\n' },
  bot: { '/home/u/.config/claude-router/deepseek-bots': 'PM bot\n' }
}

for (const [kind, id, source, email, matched] of [
  ['path', 'cw', 'ancestor', 'b@x', '/home/u/DEV/client'],
  ['bot', 'pm', 'direct', 'c@x', '/home/u/.orca/bots/pm']
] as const) {
  test(`${ROUTING} 偵測不到路由器腳本時忽略 DeepSeek 規則，往下解析帳號綁定 — 沒有路由器腳本時 ${kind} 規則不生效`, async () => {
    router = await mountRouter(
      linuxBox({ ...ROUTING_BOX, routerScript: 'none', files: { '/home/u/.orca/bots/pm/bot.json': JSON.stringify({ name: 'PM bot' }), ...RULES[kind] } }),
      { known: ROUTING_KNOWN }
    )
    await routerReady(router)
    const c = provider(await get(router, id), 'claude').current
    assert.deepEqual({ source: c?.source, email: c?.email, matchedPath: c?.matchedPath }, { source, email, matchedPath: matched })
    await finish(router)
  })
}

for (const script of ['ok', 'outdated'] as const) {
  test(`${ROUTING} 偵測到路由器腳本時 DeepSeek 規則最優先 — 路由器腳本 ${script} 時 bot 規則仍生效（Q3 對照）`, async () => {
    router = await mountRouter(
      linuxBox({ ...ROUTING_BOX, routerScript: script, files: { '/home/u/.orca/bots/pm/bot.json': JSON.stringify({ name: 'PM bot' }), ...RULES.bot } }),
      { known: ROUTING_KNOWN }
    )
    await routerReady(router)
    const c = provider(await get(router, 'pm'), 'claude').current
    assert.deepEqual({ source: c?.source, email: c?.email, detail: c?.detail }, { source: 'deepseek', email: null, detail: 'DeepSeek 規則（bot:PM bot）' })
    await finish(router)
  })
}

for (const [script, deepseek] of [['none', false], ['outdated', true]] as const) {
  test(`${GROUP} 沒有路由器腳本時 bot 不標示 DeepSeek — 路由器腳本 ${script}`, async () => {
    const r = await mount({ routerScript: script, files: { ...BOX.files, [`${HOME}/.config/claude-router/deepseek-bots`]: 'UI 主管\n' } })
    const s = await get(r)
    assert.deepEqual(s.bots, [{ slug: 'ui', name: 'UI 主管', path: `${HOME}/.orca/bots/ui`, deepseek }])
    await finish(r)
  })
}

// ---------------------------------------------------------------- Q5: the current account's warning (worker side)

for (const [email, warning] of [
  ['gone@example.com', 'ccswap 沒有此帳號'],
  ['work@example.com', '此帳號需要重新登入'],
  ['team@example.com', null]
] as const) {
  test(`${GROUP} 目前 workspace 用的帳號已不在 ccswap 或需要重新登入時，目前帳號附上警告 — ${email}`, async () => {
    const r = await mount({ claudeBindings: { [`${HOME}/DEV`]: email } }, { known: [{ id: 'w1', path: `${HOME}/DEV`, name: 'dev' }] })
    const s = await get(r, 'w1')
    const c = provider(s, 'claude').current
    assert.deepEqual({ source: c?.source, email: c?.email, warning: c?.warning }, { source: 'direct', email, warning })
    // Nothing is bound for Codex there: no account, no warning.
    assert.equal(provider(s, 'codex').current?.warning, null)
    await finish(r)
  })
}

// ---------------------------------------------------------------- Q2: workspace.list fills in the path without an Orca CLI

test(`${GROUP} 沒有 Orca CLI、topology 也沒有記錄時，以 workspace.list 的 path 顯示聚焦的本機 workspace — 沒有 Orca CLI 時仍顯示目前 workspace 的綁定`, async () => {
  const r = await mount({}, { workspaces: [{ id: 'w7', kind: 'worktree', name: 'dev', path: `${HOME}/DEV`, branch: null, hostId: 'local' }] })
  const s = await get(r, 'w7')
  assert.deepEqual(s.workspace, { workspaceId: 'w7', name: 'dev', path: `${HOME}/DEV`, gitRoot: null })
  assert.equal(s.workspaceNote, null)
  const c = provider(s, 'claude').current
  assert.deepEqual(
    { source: c?.source, email: c?.email, matchedPath: c?.matchedPath, detail: c?.detail },
    { source: 'direct', email: 'me@example.com', matchedPath: `${HOME}/DEV`, detail: '直接綁定此目錄' }
  )
  assert.equal(s.health.orcaCli, false)
  await finish(r)
})
