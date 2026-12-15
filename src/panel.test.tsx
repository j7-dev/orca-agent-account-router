import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { sample } from './fixtures'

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
