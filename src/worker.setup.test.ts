// 1-D: auto setup and the setup jobs reached through the worker (characterization of the non-pending
// Rules in setup/*.feature). The fake machine plays ccswap, claude and codex; nothing real runs.
import { afterEach, assert, test } from 'orca/testing'
import {
  ccswapListJson,
  claudeAuthStatusJson,
  finish,
  linuxBox,
  mountRouter,
  routerReady,
  waitFor,
  type BoxAccounts,
  type BoxOptions,
  type FakeChild,
  type Router,
  type RouterHost
} from './testkit'
import type { JobView, RouterState } from './protocol'

let router: Router | undefined
afterEach(() => router?.close())

const BIN = '/home/u/.local/bin'
const CLAUDE = '2.1.0'
const PLAIN = { HOME: '/home/u', PATH: '/usr/local/bin:/usr/bin:/bin' }
const NOAUTO = { HOME: '/home/u', PATH: '/usr/local/bin:/usr/bin:/bin', AGENT_ACCOUNT_ROUTER_NO_AUTOSETUP: '1' }
const ACCOUNTS: BoxAccounts = { claude: [{ email: 'me@example.com' }, { email: 'work@example.com', needsRelogin: true }], codex: [{ email: 'client@example.com' }] }

/** Auto setup off (the way tests of the requests want it), unless `env` says otherwise. */
async function mount(box: BoxOptions = {}, host: RouterHost = {}): Promise<Router> {
  router = await mountRouter(linuxBox({ accounts: ACCOUNTS, env: NOAUTO, ...box }), host)
  await routerReady(router)
  return router
}

const state = (r: Router) => r.worker.request('state.get', { workspaceId: null }) as Promise<RouterState>
const job = async (r: Router): Promise<JobView | null> => (await state(r)).setup.job
const child = (r: Router, re: RegExp): FakeChild => {
  const c = r.machine.children.find((x) => re.test(x.call.line))
  assert.ok(c, `no child matched ${re}`)
  return c
}
const failure = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
    return null
  } catch (err) {
    const e = err as { code?: string; message?: string }
    return { code: e.code ?? 'none', message: e.message ?? '' }
  }
}
const changes = (r: Router) => r.worker.posts.filter((p) => p.event === 'state.changed').length

const AUTO = '[setup/自動設定]'
const INSTALL = '[setup/安裝並設定ccswap]'
const ADD = '[setup/新增帳號]'
const CANCEL = '[setup/取消設定工作]'
const CODE = '[setup/送出登入代碼]'
const RELOGIN = '[setup/重新登入帳號]'
const AGY = '[setup/匯入Antigravity登入]'
const DISMISS = '[setup/關閉設定工作結果]'

/** The login scripts the add-account tests use: `auth login` / `codex login` wait for the test. */
function loginScripts(r: Router, signedIn: string | null = 'work@example.com'): void {
  const m = r.machine
  m.script({ match: new RegExp(`^${CLAUDE} auth login`), hang: true })
  m.script({ match: /^codex login -c /, hang: true })
  m.script({
    match: `${CLAUDE} auth status --json`,
    respond: (c) => (c.env?.CLAUDE_CONFIG_DIR ? { stdout: claudeAuthStatusJson({ loggedIn: !!signedIn, email: signedIn }) } : undefined)
  })
  m.script({ match: 'ccswap add' })
  m.script({ match: 'ccswap codex add' })
}

// ---------------------------------------------------------------- 自動設定

const NOW = () => Date.now()
const autoAt = (r: Router) => r.host.data().storage.autoInstallAt

for (const [name, env, busy] of [
  ['有設定工作正在進行', PLAIN, true],
  ['NODE_TEST_CONTEXT 已設定', { ...PLAIN, NODE_TEST_CONTEXT: '1' }, false],
  ['AGENT_ACCOUNT_ROUTER_NO_AUTOSETUP 已設定', NOAUTO, false],
  ['CLAUDE_ACCOUNT_ROUTER_NO_AUTOSETUP 已設定', { ...PLAIN, CLAUDE_ACCOUNT_ROUTER_NO_AUTOSETUP: '1' }, false]
] as const) {
  test(`${AUTO} 有設定工作、在測試之下、或設了關閉開關時完全不做 — ${name}`, async () => {
    const r = await mount({ ccswap: false, env: { ...env }, bins: busy ? [`${BIN}/uv`] : [] })
    if (busy) {
      r.machine.script({ match: 'uv tool install ccswap', hang: true })
      await r.worker.request('setup.install', { workspaceId: null })
      await waitFor(() => r.machine.calls.some((c) => c.line === 'uv tool install ccswap'))
    }
    const calls = r.machine.calls.length
    r.machine.timers.fire(15_000)
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(autoAt(r), undefined)
    assert.equal(r.machine.calls.length, calls, '不應執行任何安裝或匯入指令')
    await finish(r)
  })
}

for (const [hours, install] of [[1, false], [23, false], [25, true], [null, true]] as const) {
  test(`${AUTO} 沒有 ccswap 時一天最多自動安裝一次 — 上次 ${hours ?? '從未'} 小時前`, async () => {
    const last = hours === null ? undefined : NOW() - hours * 3_600_000
    const r = await mount({ ccswap: false, env: PLAIN }, { storage: last === undefined ? {} : { autoInstallAt: last } })
    r.machine.timers.fire(15_000)
    if (install) {
      await waitFor(() => (autoAt(r) as number | undefined) !== last)
      assert.ok(Math.abs((autoAt(r) as number) - NOW()) < 5_000)
    } else {
      await new Promise((resolve) => setTimeout(resolve, 60))
      assert.equal(autoAt(r), last)
    }
    await finish(r)
  })
}

test(`${AUTO} 沒有 ccswap 且可嘗試時先記下嘗試時間，再以「安裝並設定 ccswap」工作自動安裝 — 第一次啟用時自動安裝`, async () => {
  const r = await mount({ ccswap: false, env: PLAIN, bins: [`${BIN}/uv`] })
  r.machine.script({ match: 'uv tool install ccswap', hang: true })
  r.machine.timers.fire(15_000)
  await waitFor(() => r.machine.calls.some((c) => c.line === 'uv tool install ccswap'))
  assert.ok(Math.abs((autoAt(r) as number) - NOW()) < 5_000)
  const v = await job(r)
  assert.deepEqual({ kind: v?.kind, title: v?.title, status: v?.status }, { kind: 'install', title: '安裝並設定 ccswap', status: 'running' })
  await finish(r)
})

for (const [login, added] of [['new@example.com', true], ['me@example.com', false], [null, false]] as const) {
  test(`${AUTO} 有 ccswap 時 Claude 預設登入不在 ccswap 裡就安靜地 ccswap add — 登入 ${login ?? '未登入'}`, async () => {
    const r = await mount({ claude: { loggedIn: login !== null, email: login }, env: PLAIN, commands: [{ match: 'ccswap add' }] })
    r.machine.timers.fire(15_000)
    await new Promise((resolve) => setTimeout(resolve, 80))
    await waitFor(() => r.machine.children.every((c) => !c.running))
    assert.equal(r.machine.calls.some((c) => c.line === 'ccswap add'), added)
    assert.equal(await job(r), null, '安靜匯入不建立設定工作')
    await finish(r)
  })
}

for (const [count, loggedIn, added] of [[0, true, true], [0, false, false], [1, true, false]] as const) {
  test(`${AUTO} 只有 ccswap 沒有 Codex 帳號、Codex 已登入時才安靜地 ccswap codex add — 帳號數 ${count}、登入 ${loggedIn}`, async () => {
    const accounts: BoxAccounts = { claude: [{ email: 'me@example.com' }], codex: count ? [{ email: 'client@example.com' }] : [] }
    const r = await mount({ accounts, codex: { loggedIn }, env: PLAIN, commands: [{ match: 'ccswap codex add' }] })
    r.machine.timers.fire(15_000)
    await new Promise((resolve) => setTimeout(resolve, 80))
    await waitFor(() => r.machine.children.every((c) => !c.running))
    assert.equal(r.machine.calls.some((c) => c.line === 'ccswap codex add'), added)
    await finish(r)
  })
}

test(`${AUTO} 有匯入任何帳號後清掉登入快取、重讀全部資料並通知面板 — 匯入後面板更新`, async () => {
  let imported = false
  const r = await mount({
    claude: { loggedIn: true, email: 'new@example.com' },
    env: PLAIN,
    commands: [
      { match: 'ccswap add', respond: () => void (imported = true) },
      { match: 'ccswap list --json', respond: () => ({ stdout: ccswapListJson({ ...ACCOUNTS, claude: [...(ACCOUNTS.claude ?? []), ...(imported ? [{ email: 'new@example.com' }] : [])] }) }) }
    ]
  })
  const before = changes(r)
  r.machine.timers.fire(15_000)
  await waitFor(() => changes(r) > before && imported)
  await waitFor(async () => (await state(r)).providers[0].accounts.some((a) => a.email === 'new@example.com'))
  await finish(r)
})

// ---------------------------------------------------------------- 安裝並設定ccswap

test(`${INSTALL} 同一時間只能有一個設定工作 — 安裝中再按一次回傳目前的工作`, async () => {
  const r = await mount()
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
  const s = (await r.worker.request('setup.install', { workspaceId: null })) as RouterState
  assert.deepEqual({ kind: s.setup.job?.kind, title: s.setup.job?.title, status: s.setup.job?.status }, { kind: 'add', title: '新增 Claude 帳號', status: 'running' })
  await finish(r)
})

test(`${INSTALL} 工作結束後 worker 清掉登入快取並重讀全部資料，再通知面板 — 安裝完成後帳號出現在面板`, async () => {
  const r = await mount({ ccswap: false, bins: [`${BIN}/uv`], claude: false, sequence: false })
  let installed = false
  r.machine.script({
    match: 'uv tool install ccswap',
    respond: () => {
      installed = true
      r.machine.bins.add(`${BIN}/ccswap`)
    }
  })
  r.machine.script({ match: 'ccswap list --json', respond: () => (installed ? { stdout: ccswapListJson(ACCOUNTS) } : { code: 1 }) })
  r.machine.script({ match: /^ccswap (codex|agy) --help$/, stdout: 'run' })
  const before = changes(r)
  assert.equal((await state(r)).setup.ccswap, null)
  await r.worker.request('setup.install', { workspaceId: null })
  await waitFor(async () => (await job(r))?.status === 'done')
  await waitFor(async () => (await state(r)).providers[0].accounts.length === 2)
  assert.ok(changes(r) > before)
  assert.equal((await state(r)).setup.ccswap, `${BIN}/ccswap`)
  await finish(r)
})

// ---------------------------------------------------------------- 新增帳號

test(`${ADD} email 可省略；有填時必須像 email — email 格式不對`, async () => {
  const r = await mount()
  assert.deepEqual(await failure(() => r.worker.request('account.add', { workspaceId: null, provider: 'claude', email: 'not-an-email' })), { code: 'invalid_params', message: 'email 格式不對' })
  await finish(r)
})

test(`${ADD} Antigravity 不能在面板登入 — 新增 Antigravity 帳號被拒絕`, async () => {
  const r = await mount()
  assert.deepEqual(await failure(() => r.worker.request('account.add', { workspaceId: null, provider: 'agy' })), {
    code: 'invalid_params',
    message: 'Antigravity 帳號請先用 agy 登入，再按「匯入目前的登入」'
  })
  await finish(r)
})

for (const [name, box, provider, message] of [
  ['本機沒有 ccswap', { ccswap: false }, 'claude', '請先安裝 ccswap'],
  ['本機沒有 claude', { claude: false }, 'claude', '找不到 Claude Code（claude）'],
  ['本機沒有 codex', {}, 'codex', '找不到 Codex CLI（codex）']
] as const) {
  test(`${ADD} 需要 ccswap 與該 agent 的 CLI，缺少時回報 unavailable — ${name}`, async () => {
    const r = await mount(box as BoxOptions)
    assert.deepEqual(await failure(() => r.worker.request('account.add', { workspaceId: null, provider })), { code: 'unavailable', message })
    await finish(r)
  })
}

test(`${ADD} 已有設定工作在跑時拒絕 — 另一個步驟進行中`, async () => {
  const r = await mount()
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
  assert.deepEqual(await failure(() => r.worker.request('account.add', { workspaceId: null, provider: 'claude' })), { code: 'conflict', message: '另一個設定步驟還在進行中' })
  await finish(r)
})

test(`${ADD} Claude：暫時資料夾登入，以 claude auth status 取得 email，再 ccswap add — 新增 Claude 帳號成功`, async () => {
  const r = await mount()
  loginScripts(r)
  const s = (await r.worker.request('account.add', { workspaceId: null, provider: 'claude', email: 'work@example.com' })) as RouterState
  assert.deepEqual(
    { kind: s.setup.job?.kind, title: s.setup.job?.title, status: s.setup.job?.status, message: s.setup.job?.message },
    { kind: 'add', title: '新增 Claude 帳號', status: 'running', message: '瀏覽器應該已開啟登入頁；登入後這裡會自動完成' }
  )
  const login = child(r, /auth login/)
  assert.equal(login.call.line, `${CLAUDE} auth login --email work@example.com`)
  const profile = login.call.env?.CLAUDE_CONFIG_DIR
  assert.match(profile ?? '', /^\/tmp\/agent-account-router-/)
  login.exit(0)
  await waitFor(async () => (await job(r))?.status === 'done')
  assert.equal((await job(r))?.message, '已加入 work@example.com')
  assert.equal(child(r, /^ccswap add$/).call.env?.CLAUDE_CONFIG_DIR, profile)
  assert.ok(r.machine.removed.includes(profile!), '暫時資料夾被刪除')
  await finish(r)
})

test(`${ADD} Codex：暫時 CODEX_HOME 以檔案式憑證登入，完成後 ccswap codex add — 新增 Codex 帳號成功`, async () => {
  const r = await mount({ codex: { loggedIn: true } })
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'codex' })
  const login = child(r, /^codex login/)
  assert.equal(login.call.line, 'codex login -c cli_auth_credentials_store="file"')
  const home = login.call.env?.CODEX_HOME
  assert.match(home ?? '', /^\/tmp\/codex-account-router-/)
  login.exit(0)
  await waitFor(async () => (await job(r))?.status === 'done')
  assert.equal((await job(r))?.message, '已加入 Codex 帳號')
  assert.equal(child(r, /^ccswap codex add$/).call.env?.CODEX_HOME, home)
  assert.ok(r.machine.removed.includes(home!))
  await finish(r)
})

test(`${ADD} CLI 印出的登入網址會被擷取，要求貼代碼時等待代碼 — OSC 8 連結與 paste code`, async () => {
  const r = await mount()
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
  const login = child(r, /auth login/)
  login.write('stdout', '\x1b]8;;https://claude.ai/oauth/authorize?a=1&b=2\x07https://claude.ai/oauth/authorize?a=1&b=2\x1b]8;;\x07\n')
  login.write('stdout', 'Paste code here if prompted > ')
  const v = await job(r)
  assert.equal(v?.url, 'https://claude.ai/oauth/authorize?a=1&b=2')
  assert.equal(v?.waitingForCode, true)
  await finish(r)
})

for (const [name, message] of [
  ['登入程序以結束代碼 1 結束', '登入沒有完成（結束代碼 1）'],
  ['登入超過 15 分鐘', '登入逾時（15 分鐘）'],
  ['ccswap add 失敗並輸出 boom', 'ccswap add 失敗：boom']
] as const) {
  test(`${ADD} 登入非 0 結束、逾時或加入 ccswap 失敗時工作標示失敗，暫時資料夾被刪除 — ${name}`, async () => {
    const r = await mount()
    loginScripts(r)
    if (name.startsWith('ccswap')) r.machine.script({ match: 'ccswap add', code: 1, stderr: 'boom' })
    await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
    const login = child(r, /auth login/)
    const profile = login.call.env!.CLAUDE_CONFIG_DIR!
    if (name.includes('15')) r.machine.timers.fire(15 * 60_000)
    else login.exit(name.includes('結束代碼') ? 1 : 0)
    await waitFor(async () => (await job(r))?.status === 'failed')
    assert.equal((await job(r))?.message, message)
    if (name.includes('15')) assert.equal(login.killed, true)
    await waitFor(() => r.machine.removed.includes(profile))
    await finish(r)
  })
}

// ---------------------------------------------------------------- 取消 / 送出代碼 / 關閉

test(`${CANCEL} 沒有進行中的工作時什麼都不做，照樣回傳狀態 — 沒有工作可取消`, async () => {
  const r = await mount()
  const s = (await r.worker.request('job.cancel', { workspaceId: null })) as RouterState
  assert.equal(s.setup.job, null)
  await finish(r)
})

test(`${CANCEL} 結束子程序，標示已取消，並刪除暫時設定資料夾 — 取消登入`, async () => {
  const r = await mount()
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
  const login = child(r, /auth login/)
  const profile = login.call.env!.CLAUDE_CONFIG_DIR!
  const s = (await r.worker.request('job.cancel', { workspaceId: null })) as RouterState
  assert.deepEqual({ status: s.setup.job?.status, message: s.setup.job?.message }, { status: 'cancelled', message: '已取消' })
  assert.equal(login.killed, true)
  await waitFor(() => r.machine.removed.includes(profile))
  await finish(r)
})

for (const [name, code] of [['空字串', ''], ['全形空白', '　   　'], ['2001 個字元', 'a'.repeat(2001)]] as const) {
  test(`${CODE} 代碼去掉空白後不可為空且不超過 2000 字元 — ${name}`, async () => {
    const r = await mount()
    assert.deepEqual(await failure(() => r.worker.request('job.code', { workspaceId: null, code })), { code: 'invalid_params', message: '請貼上登入頁顯示的代碼' })
    await finish(r)
  })
}

test(`${CODE} 必須有進行中、可輸入的登入工作 — 沒有等待中的登入`, async () => {
  const r = await mount()
  assert.deepEqual(await failure(() => r.worker.request('job.code', { workspaceId: null, code: 'abc123' })), { code: 'conflict', message: '沒有等待中的登入' })
  await finish(r)
})

test(`${CODE} 代碼去頭尾空白加換行送進登入程序並記一行（已送出代碼） — 送出代碼`, async () => {
  const r = await mount()
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
  const login = child(r, /auth login/)
  login.write('stdout', 'Paste code here if prompted > ')
  assert.equal((await job(r))?.waitingForCode, true)
  const s = (await r.worker.request('job.code', { workspaceId: null, code: '  abc123  ' })) as RouterState
  assert.deepEqual(login.call.stdin, ['abc123\n'])
  assert.equal(s.setup.job?.waitingForCode, false)
  assert.equal(s.setup.job?.log.at(-1), '（已送出代碼）')
  await finish(r)
})

test(`${DISMISS} 工作還在進行時不能關閉；已結束的工作被清除並通知面板`, async () => {
  const r = await mount()
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
  const running = (await r.worker.request('job.dismiss', { workspaceId: null })) as RouterState
  assert.equal(running.setup.job?.status, 'running')
  await r.worker.request('job.cancel', { workspaceId: null })
  const before = changes(r)
  const s = (await r.worker.request('job.dismiss', { workspaceId: null })) as RouterState
  assert.equal(s.setup.job, null)
  assert.ok(changes(r) > before)
  await finish(r)
})

// ---------------------------------------------------------------- 重新登入 / 匯入 Antigravity

for (const number of [0, 1.5]) {
  test(`${RELOGIN} 帳號編號必須是大於等於 1 的整數 — ${number}`, async () => {
    const r = await mount()
    assert.deepEqual(await failure(() => r.worker.request('account.relogin', { workspaceId: null, provider: 'claude', number, email: 'me@example.com' })), {
      code: 'invalid_params',
      message: '帳號編號不對'
    })
    await finish(r)
  })
}

test(`${RELOGIN} Claude：以 ccswap relogin <編號> 進行登入工作 — 重新登入 Claude 帳號 2`, async () => {
  const r = await mount()
  r.machine.script({ match: 'ccswap relogin 2', hang: true })
  const s = (await r.worker.request('account.relogin', { workspaceId: null, provider: 'claude', number: 2, email: 'work@example.com' })) as RouterState
  assert.deepEqual({ kind: s.setup.job?.kind, title: s.setup.job?.title, status: s.setup.job?.status }, { kind: 'relogin', title: '重新登入帳號 2', status: 'running' })
  child(r, /^ccswap relogin 2$/).exit(0)
  await waitFor(async () => (await job(r))?.status === 'done')
  assert.equal((await job(r))?.message, '帳號 2 已重新登入')
  await finish(r)
})

test(`${RELOGIN} Codex：重新走一次新增 Codex 帳號的登入 — 重新登入 Codex 帳號`, async () => {
  const r = await mount({ codex: { loggedIn: true } })
  loginScripts(r)
  const s = (await r.worker.request('account.relogin', { workspaceId: null, provider: 'codex', number: 2, email: 'client@example.com' })) as RouterState
  assert.deepEqual({ kind: s.setup.job?.kind, title: s.setup.job?.title }, { kind: 'add', title: '新增 Codex 帳號' })
  assert.match(child(r, /^codex login/).call.env?.CODEX_HOME ?? '', /^\/tmp\/codex-account-router-/)
  await finish(r)
})

for (const [result, status, message] of [
  ['成功', 'done', '已加入'],
  ['失敗', 'failed', '失敗：Native Antigravity switching requires macOS Keychain']
] as const) {
  test(`${AGY} 以 ccswap agy add 匯入，結果寫在設定工作上 — ${result}`, async () => {
    const r = await mount()
    r.machine.script(result === '成功' ? { match: 'ccswap agy add' } : { match: 'ccswap agy add', code: 1, stderr: 'Native Antigravity switching requires macOS Keychain\n' })
    await r.worker.request('account.importAgy', { workspaceId: null })
    await waitFor(async () => (await job(r))?.status === status)
    const v = await job(r)
    assert.deepEqual({ kind: v?.kind, title: v?.title, status: v?.status, message: v?.message }, { kind: 'add', title: '匯入目前的 Antigravity 登入', status, message })
    await finish(r)
  })
}

// ---------------------------------------------------------------- Q15: a Codex re-login must be the same account

const b64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const authJson = (email: string) => JSON.stringify({ tokens: { id_token: `${b64url('{"alg":"RS256"}')}.${b64url(JSON.stringify({ email }))}.c2ln` } })
const RULE_Q15 = 'Codex 重新登入後比對登入的帳號：與要重新登入的帳號不同時不加入 ccswap，工作標示失敗並提示'

for (const [signedIn, added, status, message] of [
  ['client@example.com', true, 'done', '已加入 Codex 帳號'],
  [' Client@Example.COM ', true, 'done', '已加入 Codex 帳號'],
  ['other@example.com', false, 'failed', '登入的是 other@example.com，不是 client@example.com；未加入 ccswap'],
  [null, false, 'failed', '登入的是（無法確認的帳號），不是 client@example.com；未加入 ccswap']
] as const) {
  test(`${RELOGIN} ${RULE_Q15} — 登入的帳號為 ${signedIn ?? '（讀不到 auth.json）'}`, async () => {
    const r = await mount({ codex: { loggedIn: true } })
    loginScripts(r)
    await r.worker.request('account.relogin', { workspaceId: null, provider: 'codex', number: 2, email: 'client@example.com' })
    const login = child(r, /^codex login/)
    const home = login.call.env!.CODEX_HOME!
    if (signedIn) r.machine.files[`${home}/auth.json`] = authJson(signedIn)
    login.exit(0)
    await waitFor(async () => (await job(r))?.status !== 'running')
    const v = await job(r)
    assert.deepEqual({ status: v?.status, message: v?.message }, { status, message })
    assert.equal(r.machine.calls.some((c) => c.line === 'ccswap codex add'), added)
    await waitFor(() => r.machine.removed.includes(home))
    await finish(r)
  })
}

test(`${ADD} email 參數不使用 — 新增 Codex 帳號不比對登入的帳號（Q15 只用於重新登入）`, async () => {
  const r = await mount({ codex: { loggedIn: true } })
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'codex', email: 'x@y.z' })
  const login = child(r, /^codex login/)
  r.machine.files[`${login.call.env!.CODEX_HOME!}/auth.json`] = authJson('someone@else.com')
  login.exit(0)
  await waitFor(async () => (await job(r))?.status === 'done')
  assert.ok(r.machine.calls.some((c) => c.line === 'ccswap codex add'))
  await finish(r)
})

// ---------------------------------------------------------------- Q16: deactivating cancels the setup job

const ON = '[orca-events/啟用plugin]'
const RULE_Q16 = '停用時取消進行中的設定工作：結束登入 / 安裝子程序並刪除暫時設定資料夾'

test(`${ON} ${RULE_Q16} — 停用時清理進行中的登入`, async () => {
  const r = await mount()
  loginScripts(r)
  await r.worker.request('account.add', { workspaceId: null, provider: 'claude' })
  const login = child(r, /auth login/)
  const profile = login.call.env!.CLAUDE_CONFIG_DIR!
  assert.ok(r.machine.exists(profile))
  await r.worker.deactivate()
  assert.equal(login.killed, true, '登入程序應已結束')
  assert.equal(r.machine.exists(profile), false, '暫時資料夾不應存在')
  await finish(r)
})

test(`${ON} ${RULE_Q16} — 停用時結束進行中的安裝子程序，之後不再執行任何步驟`, async () => {
  const r = await mount({ ccswap: false, bins: [`${BIN}/uv`] })
  r.machine.script({ match: 'uv tool install ccswap', hang: true })
  await r.worker.request('setup.install', { workspaceId: null })
  await waitFor(() => r.machine.calls.some((c) => c.line === 'uv tool install ccswap'))
  const install = child(r, /^uv tool install ccswap$/)
  await r.worker.deactivate()
  assert.equal(install.killed, true)
  const calls = r.machine.calls.length
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(r.machine.calls.length, calls, '停用後不應再執行下一個步驟')
  await finish(r)
})

test(`${ON} ${RULE_Q16} — 沒有進行中的工作時停用不報錯`, async () => {
  const r = await mount()
  await r.worker.deactivate()
  assert.deepEqual(r.machine.children.filter((c) => c.killed), [])
  await finish(r)
})
