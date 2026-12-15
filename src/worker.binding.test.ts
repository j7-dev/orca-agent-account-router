// 1-B: panel requests `bind` / `unbind`, as they behave today (characterization of the non-pending
// Rules in binding/綁定目錄帳號.feature and binding/解除目錄綁定.feature). Fake machine only.
import { afterEach, assert, test } from 'orca/testing'
import { ccswapListJson, finish, linuxBox, mappingsJson, mountRouter, routerReady, waitFor, winBox, type BoxOptions, type Router, type RouterHost } from './testkit'
import type { RouterState } from './protocol'

let router: Router | undefined
afterEach(() => router?.close())

const MAPPINGS = '/home/u/.local/share/claude-swap/mappings.json'
const ACCOUNTS = {
  claude: [{ email: 'me@example.com' }, { email: 'work@example.com', needsRelogin: true }],
  codex: [{ email: 'me@example.com' }, { email: 'client@example.com' }]
}

async function mount(box: BoxOptions = {}, host: RouterHost = {}): Promise<Router> {
  router = await mountRouter(linuxBox({ accounts: ACCOUNTS, ...box }), host)
  await routerReady(router)
  return router
}

const GROUP = '[binding/綁定目錄帳號]'
const UNBIND = '[binding/解除目錄綁定]'

/** What a request failed with: its error code and message. */
async function failure(fn: () => Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try {
    await fn()
    return null
  } catch (err) {
    const e = err as { code?: string; message?: string }
    return { code: e.code ?? 'none', message: e.message ?? '' }
  }
}

const bindingsOf = (s: RouterState, provider: string) => s.providers.find((p) => p.id === provider)?.bindings ?? []
const currentOf = (s: RouterState, provider: string) => s.providers.find((p) => p.id === provider)?.current ?? null

/** Makes `ccswap map` / `ccswap unmap` write mappings.json the way ccswap does. */
function ccswapStore(r: Router, initial: Record<string, string> = {}): Record<string, string> {
  const map = { ...initial }
  const write = () => (r.machine.files[MAPPINGS] = mappingsJson(map))
  r.machine.script({ match: /^ccswap map \S+ .+$/, respond: (c) => void ((map[c.args.slice(2).join(' ')] = c.args[1]), write()) })
  r.machine.script({ match: /^ccswap unmap .+$/, respond: (c) => void (delete map[c.args.slice(1).join(' ')], write()) })
  return map
}

test(`${GROUP} agent 種類必須是 claude、codex 或 agy — 不認得的 agent 被拒絕`, async () => {
  const r = await mount()
  const err = await failure(() => r.worker.request('bind', { workspaceId: null, provider: 'gemini' as never, path: '/tmp/x', email: 'me@example.com' }))
  assert.deepEqual(err, { code: 'invalid_params', message: '不認得的 agent' })
  await finish(r)
})

for (const path of ['relative/path', 'x\\y', '/tmp/a\0b']) {
  test(`${GROUP} 路徑必須是絕對路徑且不含 NUL — ${JSON.stringify(path)}`, async () => {
    const r = await mount()
    const err = await failure(() => r.worker.request('bind', { workspaceId: null, provider: 'claude', path, email: 'me@example.com' }))
    assert.deepEqual(err, { code: 'invalid_params', message: '路徑必須是絕對路徑' })
    assert.deepEqual(r.machine.calls.filter((c) => c.line.startsWith('ccswap map')), [])
    await finish(r)
  })
}

test(`${GROUP} 帳號必須是 ccswap 裡該 agent 的帳號 — ccswap 沒有的 Codex 帳號被拒絕`, async () => {
  const r = await mount()
  const err = await failure(() => r.worker.request('bind', { workspaceId: null, provider: 'codex', path: '/home/me/DEV/site', email: 'nobody@x.com' }))
  assert.deepEqual(err, { code: 'invalid_params', message: 'ccswap 沒有 Codex 帳號 nobody@x.com' })
  assert.equal(r.host.data().storage.bindings, undefined)
  await finish(r)
})

test(`${GROUP} 帳號不在快取中時先重讀 ccswap 帳號清單 — 剛在 Orca 外加入的帳號可綁定`, async () => {
  const r = await mount()
  ccswapStore(r)
  const lists = r.machine.calls.filter((c) => c.line === 'ccswap list --json').length
  // team@example.com was added outside Orca after the worker cached the list.
  r.machine.script({ match: 'ccswap list --json', respond: () => ({ stdout: ccswapListJson({ ...ACCOUNTS, claude: [...ACCOUNTS.claude, { email: 'team@example.com' }] }) }) })
  const s = await r.worker.request('bind', { workspaceId: null, provider: 'claude', path: '/home/me/DEV', email: 'team@example.com' })
  assert.ok(r.machine.calls.filter((c) => c.line === 'ccswap list --json').length > lists)
  assert.deepEqual(bindingsOf(s, 'claude'), [{ path: '/home/me/DEV', email: 'team@example.com' }])
  await finish(r)
})

for (const [path, stored] of [
  ['/home/me/DEV/site/', '/home/me/DEV/site'],
  ['C:\\work\\client\\', 'C:\\work\\client'],
  ['/', '/'],
  ['C:\\', 'C:\\']
] as const) {
  test(`${GROUP} 路徑結尾分隔符會被去掉，根目錄保留 — ${JSON.stringify(path)}`, async () => {
    const r = await mount()
    const s = await r.worker.request('bind', { workspaceId: null, provider: 'codex', path, email: 'client@example.com' })
    assert.deepEqual(bindingsOf(s, 'codex'), [{ path: stored, email: 'client@example.com' }])
    await finish(r)
  })
}

test(`${GROUP} 綁定 Claude 需要 ccswap；ccswap map 失敗時回報 ccswap 的錯誤訊息`, async () => {
  const r = await mount()
  r.machine.script({ match: 'ccswap map me@example.com /home/me/DEV', code: 1, stderr: 'permission denied\n' })
  const err = await failure(() => r.worker.request('bind', { workspaceId: null, provider: 'claude', path: '/home/me/DEV', email: 'me@example.com' }))
  assert.deepEqual(err, { code: 'action_failed', message: 'ccswap map 失敗：permission denied' })
  await finish(r)
})

test(`${GROUP} Claude 綁定以 ccswap map 寫進 ccswap 並立即重讀 mappings.json — 綁定 Claude 目錄`, async () => {
  const r = await mount()
  ccswapStore(r)
  const s = await r.worker.request('bind', { workspaceId: null, provider: 'claude', path: '/home/me/DEV', email: 'me@example.com' })
  assert.ok(r.machine.calls.some((c) => c.line === 'ccswap map me@example.com /home/me/DEV'))
  assert.deepEqual(bindingsOf(s, 'claude'), [{ path: '/home/me/DEV', email: 'me@example.com' }])
  // Claude bindings live in ccswap, not in the plugin's storage.
  assert.equal(r.host.data().storage.bindings, undefined)
  await finish(r)
})

test(`${GROUP} Codex 綁定寫進 plugin storage，同一路徑重綁覆蓋同種 agent、不影響其他 agent — 同一路徑改綁 Codex 帳號`, async () => {
  const r = await mount(
    { claudeBindings: { '/home/me/DEV/site': 'me@example.com' } },
    { storage: { bindings: { codex: { '/home/me/DEV/site': 'me@example.com' } } } }
  )
  const s = await r.worker.request('bind', { workspaceId: null, provider: 'codex', path: '/home/me/DEV/site', email: 'client@example.com' })
  assert.deepEqual(bindingsOf(s, 'codex'), [{ path: '/home/me/DEV/site', email: 'client@example.com' }])
  assert.deepEqual(bindingsOf(s, 'claude'), [{ path: '/home/me/DEV/site', email: 'me@example.com' }])
  assert.deepEqual(r.host.data().storage.bindings, { codex: { '/home/me/DEV/site': 'client@example.com' } })
  await finish(r)
})

test(`${GROUP} 需要重新登入的帳號也可以被綁定 — work@example.com`, async () => {
  const r = await mount()
  ccswapStore(r)
  const s = await r.worker.request('bind', { workspaceId: null, provider: 'claude', path: '/home/me/DEV', email: 'work@example.com' })
  assert.deepEqual(bindingsOf(s, 'claude'), [{ path: '/home/me/DEV', email: 'work@example.com' }])
  await finish(r)
})

const FOCUSED = { workspaceId: 'w3', branch: 'main', displayName: 'site', terminals: [] }
const SITE = { id: 'w3', path: '/home/me/DEV/site', name: 'site' }

test(`${GROUP} 成功後回傳新的完整狀態，更新狀態列、通知面板 — 綁定後狀態列與面板同步`, async () => {
  const r = await mount({}, { readContext: FOCUSED, known: [SITE] })
  const before = r.worker.host.callsOf('statusBar.update').length
  const posts = r.worker.posts.filter((p) => p.event === 'state.changed').length
  const s = await r.worker.request('bind', { workspaceId: 'w3', provider: 'codex', path: '/home/me/DEV/site', email: 'client@example.com' })
  assert.deepEqual(
    { source: currentOf(s, 'codex')?.source, email: currentOf(s, 'codex')?.email, matchedPath: currentOf(s, 'codex')?.matchedPath },
    { source: 'direct', email: 'client@example.com', matchedPath: '/home/me/DEV/site' }
  )
  await waitFor(() => r.worker.host.callsOf('statusBar.update').length > before)
  assert.ok(r.worker.posts.filter((p) => p.event === 'state.changed').length > posts)
  await finish(r)
})

// ---------------------------------------------------------------- unbind

for (const [provider, path, message] of [
  ['claude', 'relative/path', '路徑必須是絕對路徑'],
  ['gemini', '/tmp/x', '不認得的 agent']
] as const) {
  test(`${UNBIND} agent 種類與路徑的檢查與綁定相同 — ${provider} ${path}`, async () => {
    const r = await mount()
    const err = await failure(() => r.worker.request('unbind', { workspaceId: null, provider: provider as never, path }))
    assert.deepEqual(err, { code: 'invalid_params', message })
    await finish(r)
  })
}

for (const provider of ['claude', 'codex'] as const) {
  test(`${UNBIND} Claude 以 ccswap unmap、Codex 從 storage 刪除，不動其他 agent — 解除 ${provider}`, async () => {
    const r = await mount(
      { claudeBindings: { '/home/me/DEV/site': 'me@example.com' } },
      { storage: { bindings: { codex: { '/home/me/DEV/site': 'client@example.com' } } } }
    )
    ccswapStore(r, { '/home/me/DEV/site': 'me@example.com' })
    const s = await r.worker.request('unbind', { workspaceId: null, provider, path: '/home/me/DEV/site' })
    const other = provider === 'claude' ? 'codex' : 'claude'
    assert.deepEqual(bindingsOf(s, provider), [])
    assert.equal(bindingsOf(s, other).length, 1)
    assert.equal(r.machine.calls.some((c) => c.line === 'ccswap unmap /home/me/DEV/site'), provider === 'claude')
    await finish(r)
  })
}

test(`${UNBIND} 成功後回傳新的完整狀態，更新狀態列、通知面板 — 解除後目前帳號回到預設`, async () => {
  const r = await mount(
    {},
    { readContext: FOCUSED, known: [SITE], storage: { bindings: { codex: { '/home/me/DEV/site': 'client@example.com' } } } }
  )
  const before = r.worker.host.callsOf('statusBar.update').length
  const posts = r.worker.posts.filter((p) => p.event === 'state.changed').length
  const s = await r.worker.request('unbind', { workspaceId: 'w3', provider: 'codex', path: '/home/me/DEV/site' })
  assert.deepEqual({ source: currentOf(s, 'codex')?.source, email: currentOf(s, 'codex')?.email }, { source: 'default', email: null })
  await waitFor(() => r.worker.host.callsOf('statusBar.update').length > before)
  assert.ok(r.worker.posts.filter((p) => p.event === 'state.changed').length > posts)
  await finish(r)
})

test(`${UNBIND} 解除 Claude 綁定需要 ccswap — 沒有 ccswap（已有 /home/me/DEV 的 Claude 綁定）`, async () => {
  const r = await mount({ ccswap: false, claudeBindings: { '/home/me/DEV': 'me@example.com' } })
  const err = await failure(() => r.worker.request('unbind', { workspaceId: null, provider: 'claude', path: '/home/me/DEV' }))
  assert.deepEqual(err, { code: 'unavailable', message: '找不到 ccswap' })
  await finish(r)
})

// ---------------------------------------------------------------- Q13: unbinding what is not bound

for (const provider of ['claude', 'codex'] as const) {
  test(`${UNBIND} 解除一個本來就沒有綁定的路徑一律成功、不做任何改動 — 沒有綁定時解除 ${provider} 也成功`, async () => {
    const r = await mount({ claudeBindings: { '/home/me/DEV/site': 'me@example.com' } })
    let s: RouterState | undefined
    assert.equal(await failure(async () => (s = await r.worker.request('unbind', { workspaceId: null, provider, path: '/home/me/never' }))), null)
    assert.deepEqual(r.machine.calls.filter((c) => c.line.startsWith('ccswap unmap')), [])
    assert.equal(r.host.data().storage.bindings, undefined)
    assert.deepEqual(bindingsOf(s!, 'claude'), [{ path: '/home/me/DEV/site', email: 'me@example.com' }])
    await finish(r)
  })
}

const WIN_MAPPINGS = 'C:\\Users\\me\\.claude-swap-backup\\mappings.json'

async function mountWin(box: BoxOptions = {}, host: RouterHost = {}): Promise<Router> {
  router = await mountRouter(winBox({ accounts: ACCOUNTS, ...box }), host)
  await routerReady(router)
  return router
}

test(`${UNBIND} 判斷有沒有綁定用正規化路徑比對 — Windows 上不同寫法也能解除 Codex 綁定`, async () => {
  const r = await mountWin({}, { storage: { bindings: { codex: { 'C:\\Work\\Client': 'client@example.com', 'C:\\Other': 'me@example.com' } } } })
  const s = await r.worker.request('unbind', { workspaceId: null, provider: 'codex', path: 'c:/work/client' })
  assert.deepEqual(bindingsOf(s, 'codex'), [{ path: 'C:\\Other', email: 'me@example.com' }])
  assert.deepEqual(r.host.data().storage.bindings, { codex: { 'C:\\Other': 'me@example.com' } })
  await finish(r)
})

test(`${UNBIND} 有綁定時以儲存時的寫法呼叫 ccswap unmap — Windows 上以另一種寫法解除 Claude 綁定`, async () => {
  const r = await mountWin({ claudeBindings: { 'C:\\Work\\Client': 'me@example.com' } })
  r.machine.script({
    match: /^ccswap unmap .+$/,
    respond: (c) => {
      if (c.args[1] !== 'C:\\Work\\Client') return { code: 1, stderr: `no mapping for ${c.args[1]}\n` }
      r.machine.files[WIN_MAPPINGS] = mappingsJson({})
      return {}
    }
  })
  let s: RouterState | undefined
  assert.equal(await failure(async () => (s = await r.worker.request('unbind', { workspaceId: null, provider: 'claude', path: 'c:/work/client' }))), null)
  assert.deepEqual(r.machine.calls.filter((c) => c.line.startsWith('ccswap unmap')).map((c) => c.args), [['unmap', 'C:\\Work\\Client']])
  assert.deepEqual(bindingsOf(s!, 'claude'), [])
  await finish(r)
})

test(`${UNBIND} ccswap unmap 對存在的綁定失敗時仍回 action_failed — unmap 失敗`, async () => {
  const r = await mount({ claudeBindings: { '/home/me/DEV/site': 'me@example.com' } })
  r.machine.script({ match: 'ccswap unmap /home/me/DEV/site', code: 1, stderr: 'locked\n' })
  const err = await failure(() => r.worker.request('unbind', { workspaceId: null, provider: 'claude', path: '/home/me/DEV/site/' }))
  assert.deepEqual(err, { code: 'action_failed', message: 'ccswap unmap 失敗：locked' })
  await finish(r)
})

// ---------------------------------------------------------------- Q12: the worker refuses agents it cannot bind

for (const [label, box, provider, message] of [
  ['ccswap 沒有 agy run', {}, 'agy', 'ccswap 無法替 Antigravity 指定帳號，不能依目錄綁定'],
  ['沒有 ccswap', { ccswap: false }, 'codex', 'ccswap 無法替 Codex 指定帳號，不能依目錄綁定']
] as const) {
  test(`${GROUP} worker 也拒絕不支援依目錄綁定的 agent，錯誤碼 unavailable — ${label}`, async () => {
    // The account exists, so only the support check can stop the binding.
    const r = await mount({ ...box, accounts: { ...ACCOUNTS, agy: [{ email: 'me@example.com' }] } })
    const err = await failure(() => r.worker.request('bind', { workspaceId: null, provider, path: '/home/me/DEV', email: 'me@example.com' }))
    assert.deepEqual(err, { code: 'unavailable', message })
    assert.equal(r.host.data().storage.bindings, undefined)
    assert.deepEqual(r.machine.calls.filter((c) => c.line.startsWith('ccswap map')), [])
    await finish(r)
  })
}

test(`${GROUP} worker 也拒絕不支援依目錄綁定的 agent — 檢查順序：支援度先於帳號`, async () => {
  const r = await mount()
  const err = await failure(() => r.worker.request('bind', { workspaceId: null, provider: 'agy', path: '/home/me/DEV', email: 'nobody@x.com' }))
  assert.deepEqual(err, { code: 'unavailable', message: 'ccswap 無法替 Antigravity 指定帳號，不能依目錄綁定' })
  await finish(r)
})

for (const [provider, path, message] of [
  ['gemini', '/home/me/DEV', '不認得的 agent'],
  ['codex', 'relative/path', '路徑必須是絕對路徑']
] as const) {
  test(`${GROUP} worker 也拒絕不支援依目錄綁定的 agent — 檢查順序：agent 種類、路徑先於支援度（沒有 ccswap、${provider} ${path}）`, async () => {
    const r = await mount({ ccswap: false })
    const err = await failure(() => r.worker.request('bind', { workspaceId: null, provider: provider as never, path, email: 'me@example.com' }))
    assert.deepEqual(err, { code: 'invalid_params', message })
    await finish(r)
  })
}
