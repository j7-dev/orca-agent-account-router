import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { onRemote, sample, staleAccount } from './fixtures'
import type { RouterState } from './protocol'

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
