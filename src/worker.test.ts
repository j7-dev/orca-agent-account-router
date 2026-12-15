// The worker over a mock host. It reads this machine's ccswap files, so only behaviour that
// does not depend on them is asserted here.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const host = () =>
  mockHost({
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'workspace.readContext': null,
      'statusBar.update': { ok: true }
    }
  })

test('agents ccswap does not manage, and launches outside a workspace, go through untouched', async () => {
  const worker = await mountWorker(main, { host: host() })
  const other = await worker.hooks.fire('agent.launch.before', {
    agent: 'opencode', workspaceId: 'w1', workspaceKind: 'worktree', command: 'opencode', env: {}
  })
  assert.equal(other.kind, 'continue')
  if (other.kind === 'continue') assert.equal(other.event.command, 'opencode')
  for (const agent of ['claude', 'codex']) {
    const none = await worker.hooks.fire('agent.launch.before', {
      agent, workspaceId: null, workspaceKind: null, command: agent, env: {}
    })
    assert.equal(none.kind, 'continue')
    if (none.kind === 'continue') {
      assert.equal(none.event.command, agent)
      assert.equal(none.event.env.CLAUDE_ROUTER_ACCOUNT, undefined)
    }
  }
  await worker.deactivate()
})

test('the panel requests answer, and bad input is refused', async () => {
  const worker = await mountWorker(main, { host: host() })
  const s = await worker.request('state.get', { workspaceId: null })
  assert.deepEqual(s.providers.map((p) => p.id), ['claude', 'codex', 'agy'])
  assert.equal(s.workspace, null)
  const refused = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      return 'resolved'
    } catch (err) {
      return (err as { code?: string }).code ?? 'none'
    }
  }
  assert.equal(await refused(() => worker.request('unbind', { workspaceId: null, provider: 'claude', path: 'relative/path' })), 'invalid_params')
  assert.equal(
    await refused(() => worker.request('unbind', { workspaceId: null, provider: 'gemini' as never, path: '/tmp/x' })),
    'invalid_params'
  )
  await worker.deactivate()
})

test('a workspace on another host: launch untouched, panel says to install the plugin there', async () => {
  const worker = await mountWorker(main, {
    host: mockHost({
      results: {
        'workspace.list': {
          workspaces: [{ id: 'rw1', kind: 'folder', name: '行銷 bot', path: '/home/u/.orca/bots/seo', branch: null, hostId: 'runtime:abc' }],
          truncated: false
        },
        'workspace.readContext': null,
        'statusBar.update': { ok: true }
      }
    })
  })
  const launch = await worker.hooks.fire('agent.launch.before', {
    agent: 'claude', workspaceId: 'rw1', workspaceKind: 'folder', command: 'claude', env: {}
  })
  assert.equal(launch.kind, 'continue')
  if (launch.kind === 'continue') {
    assert.equal(launch.event.command, 'claude')
    assert.equal(launch.event.env.CLAUDE_ROUTER_ACCOUNT, undefined)
  }
  const s = await worker.request('state.get', { workspaceId: 'rw1' })
  assert.equal(s.workspace, null)
  assert.equal(s.remote?.hostId, 'runtime:abc')
  assert.match(s.workspaceNote ?? '', /也安裝並核准 Agent Account Router/)
  await worker.deactivate()
})
