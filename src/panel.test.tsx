import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { onRemote, sample } from './fixtures'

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
