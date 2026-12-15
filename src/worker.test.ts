// The worker over a mock host, on testkit's fake Linux machine: nothing on this machine runs.
import { afterEach, assert, test } from 'orca/testing'
import { fireHook, linuxBox, mountRouter, type Router, type RouterHost } from './testkit'

let router: Router | undefined
afterEach(() => router?.close())

const mount = async (host: RouterHost = {}) => (router = await mountRouter(linuxBox(), host))

/** Closes the worker, then checks it ran nothing unscripted and the host refused nothing. */
async function done(r: Router): Promise<void> {
  await r.close()
  assert.deepEqual(r.machine.unexpected, [])
  assert.deepEqual(r.worker.refusals, [])
}

test('agents ccswap does not manage, and launches outside a workspace, go through untouched', async () => {
  const r = await mount()
  const { worker } = r
  const { decision: other } = await fireHook(worker, {
    agent: 'opencode', workspaceId: 'w1', workspaceKind: 'worktree', command: 'opencode', env: {}
  })
  assert.equal(other.kind, 'continue')
  if (other.kind === 'continue') assert.equal(other.event.command, 'opencode')
  for (const agent of ['claude', 'codex']) {
    const { decision: none } = await fireHook(worker, {
      agent, workspaceId: null, workspaceKind: null, command: agent, env: {}
    })
    assert.equal(none.kind, 'continue')
    if (none.kind === 'continue') {
      assert.equal(none.event.command, agent)
      assert.equal(none.event.env.CLAUDE_ROUTER_ACCOUNT, undefined)
    }
  }
  await done(r)
})

test('the panel requests answer, and bad input is refused', async () => {
  const r = await mount()
  const { worker } = r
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
  await done(r)
})

test('a workspace on another host: launch untouched, panel says to install the plugin there', async () => {
  const r = await mount({
    workspaces: [{ id: 'rw1', kind: 'folder', name: '行銷 bot', path: '/home/u/.orca/bots/seo', branch: null, hostId: 'runtime:abc' }]
  })
  const { worker } = r
  const { decision: launch } = await fireHook(worker, {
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
  await done(r)
})
