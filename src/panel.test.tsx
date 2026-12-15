import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { onBot, onRemote, sample, staleAccount, unfocused } from './fixtures'
import type { RouterState } from './protocol'

/** 面板頂端「目前 / 管理」切換。 */
const VIEW_SWITCH = { type: 'Tabs', label: '檢視' } as const

test('shows each agent for the focused workspace, and pickers bind through the worker', async () => {
  const calls: unknown[] = []
  const host = mockHost({
    results: { 'workspace.readContext': null },
    requests: {
      'state.get': () => sample,
      bind: (input) => (calls.push(['bind', input]), sample),
      unbind: (input) => (calls.push(['unbind', input]), sample)
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /沿用上層 workspace「UI 主管」/ }))
  assert.ok(view.find({ text: /client@example\.com/ }))
  await view.select({ label: '此目錄的 Claude Code 帳號' }, 'me@example.com')
  await view.select(VIEW_SWITCH, 'manage')
  await view.select({ label: 'UI 主管 的 Claude Code 帳號' }, '__unbound__')
  assert.deepEqual(calls, [
    ['bind', { workspaceId: null, provider: 'claude', path: sample.workspace!.path, email: 'me@example.com' }],
    ['unbind', { workspaceId: null, provider: 'claude', path: '/home/me/.orca/bots/ui' }]
  ])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('a workspace on another host asks to install the plugin there instead of showing "unbound"', async () => {
  const host = mockHost({ results: { 'workspace.readContext': null }, requests: { 'state.get': () => onRemote } })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /這個 workspace 在遠端 Orca 主機上/ }))
  assert.ok(view.find({ text: /也安裝並核准 Agent Account Router/ }))
  assert.equal(view.find({ text: /此目錄的 Claude Code 帳號/ }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

// ---------------------------------------------------------------- Q5：失效帳號警告

const Q5 = '[panel/查看帳號路由狀態] 目前帳號已不在 ccswap 或需要重新登入時，卡片顯示警告'
const CLAUDE_CARD = '目前 workspace 的 Claude Code 帳號'

/** staleAccount 的 Claude 目前帳號換成指定 email 與 warning。 */
function withClaudeCurrent(email: string, warning: string | null): RouterState {
  return {
    ...staleAccount,
    providers: staleAccount.providers.map((p) => (p.id === 'claude' && p.current ? { ...p, current: { ...p.current, email, warning } } : p))
  }
}

const q5Rows: readonly { email: string; warning: string | null; shown: boolean }[] = [
  { email: 'gone@example.com', warning: 'ccswap 沒有此帳號', shown: true },
  { email: 'work@example.com', warning: '此帳號需要重新登入', shown: true },
  { email: 'team@example.com', warning: null, shown: false }
]

for (const row of q5Rows) {
  test(`${Q5} — ${row.email}：顯示警告為「${row.shown ? '是' : '否'}」`, async () => {
    const s = withClaudeCurrent(row.email, row.warning)
    const host = mockHost({ results: { 'workspace.readContext': null }, requests: { 'state.get': () => s } })
    const view = await mount(panel, { host })
    const card = view.find({ type: 'Card', label: CLAUDE_CARD })
    assert.ok(card, 'Claude 目前 workspace 卡片應存在')
    const callouts = view.findAll({ type: 'Callout' }).filter((c) => c.path.startsWith(card.path) && /帳號可能無法使用/.test(c.text))
    if (row.shown) {
      assert.equal(callouts.length, 1, '卡片內應有一個「帳號可能無法使用」警告')
      assert.equal(callouts[0].props.tone, 'warning')
      assert.match(callouts[0].text, new RegExp(row.warning as string))
    } else {
      assert.equal(callouts.length, 0, '沒有警告時卡片內不應出現警告')
      assert.equal(/此帳號需要重新登入|帳號可能無法使用/.test(card.text), false, '卡片文字不應含警告')
    }
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
    assert.deepEqual(view.refusals, [])
    await view.unmount()
  })
}

test(`${Q5} — 總覽卡該 agent 的帳號列改為 warning 色`, async () => {
  const host = mockHost({ results: { 'workspace.readContext': null }, requests: { 'state.get': () => staleAccount } })
  const view = await mount(panel, { host })
  const overviewCard = view.find({ type: 'Card', label: /^目前 workspace：/ })
  assert.ok(overviewCard, '總覽卡應存在')
  const overview = view.findAll({ type: 'KeyValue' }).find((kv) => kv.path.startsWith(overviewCard.path))
  assert.ok(overview, '總覽卡的 KeyValue 應存在')
  const items = overview.props.items as readonly { label: string; tone?: string }[]
  assert.equal(items.find((i) => i.label === 'Claude Code')?.tone, 'warning')
  assert.equal(items.find((i) => i.label === 'Codex')?.tone, 'success', '沒有警告的 agent 維持原本的來源色')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

// ---------------------------------------------------------------- 「目前 / 管理」兩種檢視

const VIEWS = '[panel/查看帳號路由狀態] 面板分「目前」「管理」兩種檢視'

function mountWith(s: RouterState) {
  const host = mockHost({ results: { 'workspace.readContext': null }, requests: { 'state.get': () => s } })
  return mount(panel, { host })
}

test(`${VIEWS} — 預設是「目前」，只顯示目前 workspace 的帳號與綁定`, async () => {
  const view = await mountWith(sample)
  const sw = view.find(VIEW_SWITCH)
  assert.ok(sw, '頂端應有「目前 / 管理」切換')
  assert.equal(sw.props.value, 'current')
  assert.ok(view.find({ type: 'Card', label: /^目前 workspace：/ }), '目前 workspace 卡片')
  assert.ok(view.find({ text: /沿用上層 workspace「UI 主管」/ }), '目前帳號的來源')
  assert.ok(view.find({ text: '綁定此目錄' }))
  assert.ok(view.find({ type: 'Select', label: '此目錄的 Claude Code 帳號' }))
  assert.ok(view.find({ type: 'Select', label: '專案的 Claude Code 帳號' }), '綁定整個專案（原 repo）')
  assert.equal(view.find({ type: 'Select', label: 'UI 主管 的 Claude Code 帳號' }), null, '不顯示 Bots 清單')
  assert.equal(view.find({ type: 'Tab', label: 'Bots' }), null, '沒有 Bots 分頁')
  assert.equal(view.find({ type: 'Tab', label: '其他目錄' }), null, '沒有其他目錄分頁')
  assert.equal(view.find({ type: 'Tab', label: '帳號' }), null, '沒有帳號分頁')
  assert.equal(view.find({ type: 'Collapsible', label: /啟動紀錄/ }), null, '不顯示啟動紀錄')
  assert.equal(view.find({ text: /優先順序/ }), null, '不顯示優先順序說明')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test(`${VIEWS} — 切到「管理」後看得到 Bots / 專案 / 其他目錄 / 帳號 / 啟動紀錄`, async () => {
  const view = await mountWith(sample)
  await view.select(VIEW_SWITCH, 'manage')
  assert.equal(view.find(VIEW_SWITCH)?.props.value, 'manage')
  for (const label of ['Bots', '專案', '其他目錄', '帳號']) assert.ok(view.find({ type: 'Tab', label }), `${label} 分頁`)
  assert.ok(view.find({ type: 'Select', label: 'UI 主管 的 Claude Code 帳號' }), 'Bots 清單')
  assert.ok(view.find({ type: 'Select', label: '啥都能做 的 Claude Code 帳號' }))
  assert.ok(view.find({ type: 'Collapsible', label: '啟動紀錄（2）' }), '啟動紀錄')
  assert.ok(view.find({ text: /優先順序/ }), '優先順序說明')
  assert.equal(view.find({ type: 'Select', label: '此目錄的 Claude Code 帳號' }), null, '不重複顯示目前 workspace 的綁定')
  await view.select({ type: 'Tabs', label: 'Claude Code 綁定' }, 'projects')
  assert.ok(view.find({ type: 'Select', label: 'site 的 Claude Code 帳號' }), '專案清單')
  await view.select({ type: 'Tabs', label: 'Claude Code 綁定' }, 'others')
  assert.ok(view.find({ type: 'Card', label: '新增目錄綁定' }), '新增其他目錄')
  assert.ok(view.find({ type: 'Select', label: '/home/me/DEV 的 Claude Code 帳號' }))
  await view.select({ type: 'Tabs', label: 'Claude Code 綁定' }, 'accounts')
  assert.ok(view.find({ type: 'Button', text: /新增 Claude Code 帳號/ }), '帳號管理')
  assert.ok(view.find({ type: 'Button', text: '重新登入' }))
  await view.select(VIEW_SWITCH, 'current')
  assert.ok(view.find({ type: 'Select', label: '此目錄的 Claude Code 帳號' }), '切回「目前」')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test(`${VIEWS} — 沒有聚焦的 workspace 時，按「管理全部綁定」切到「管理」`, async () => {
  const view = await mountWith(unfocused)
  assert.ok(view.find({ text: '目前沒有聚焦的 workspace' }))
  const button = view.find({ type: 'Button', text: '管理全部綁定' })
  assert.ok(button, '應有切到管理的按鈕')
  assert.equal(view.find({ type: 'Tab', label: 'Bots' }), null)
  await view.press(button)
  assert.equal(view.find(VIEW_SWITCH)?.props.value, 'manage')
  assert.ok(view.find({ type: 'Tab', label: 'Bots' }))
  assert.ok(view.find({ type: 'Select', label: 'UI 主管 的 Claude Code 帳號' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test(`${VIEWS} — 目前 workspace 本身是 bot 時，「目前」顯示該 bot 的綁定選單`, async () => {
  const calls: unknown[] = []
  const host = mockHost({
    results: { 'workspace.readContext': null },
    requests: { 'state.get': () => onBot, bind: (input) => (calls.push(input), onBot) }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /綁定此 bot「UI 主管」/ }))
  assert.ok(view.find({ type: 'Select', label: 'UI 主管 的 Claude Code 帳號' }))
  assert.equal(view.find({ type: 'Select', label: '此目錄的 Claude Code 帳號' }), null, '同一路徑不重複出現兩個選單')
  assert.equal(view.find({ type: 'Select', label: '啥都能做 的 Claude Code 帳號' }), null, '不顯示其他 bot')
  await view.select({ type: 'Select', label: 'UI 主管 的 Claude Code 帳號' }, 'me@example.com')
  assert.deepEqual(calls, [{ workspaceId: null, provider: 'claude', path: '/home/me/.orca/bots/ui', email: 'me@example.com' }])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test(`${VIEWS} — 健康警告在兩種檢視都顯示`, async () => {
  const s: RouterState = { ...sample, health: { ...sample.health, orcaCli: false, orcaCliPath: null } }
  const view = await mountWith(s)
  assert.ok(view.find({ type: 'Callout', label: '找不到 Orca CLI' }), '「目前」')
  await view.select(VIEW_SWITCH, 'manage')
  assert.ok(view.find({ type: 'Callout', label: '找不到 Orca CLI' }), '「管理」')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
