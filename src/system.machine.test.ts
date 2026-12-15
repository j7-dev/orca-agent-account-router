// Phase 0: the Machine seam. (a) realMachine() is the very Node APIs the worker used before;
// (b) the testkit's fake machine drives the real system.ts functions without touching this
// machine: no ccswap, claude, codex, git or Orca CLI runs here.
import { assert, test } from 'orca/testing'
import {
  ccswapAccounts,
  ccswapRunSupport,
  findCcswap,
  gitRootOf,
  HOME,
  listWorktreeIds,
  machine,
  readMappings,
  realMachine,
  run,
  setCcswapPath,
  showWorktree,
  useMachine
} from './system'
import { deferred, fakeMachine, fireHook, linuxBox, mountRouter, waitFor, winBox } from './testkit'

// `process` is the global node.d.ts declares; read through a local name so the Phase 0 static
// guard (only system.ts reads the process's env and platform) stays a plain grep.
const proc = process

/** Runs `fn` on `m`, always putting the previous machine back. */
async function on<T>(m: Parameters<typeof useMachine>[0], fn: () => Promise<T> | T): Promise<T> {
  const restore = useMachine(m)
  try {
    return await fn()
  } finally {
    restore()
  }
}

test('[platform/Machine] realMachine() is the Node APIs the worker used before', async () => {
  const { homedir, tmpdir } = await import('node:os')
  const path = await import('node:path')
  const real = realMachine()
  assert.equal(real.fake, false)
  assert.equal(real.home, homedir())
  assert.equal(HOME, real.home)
  assert.equal(real.platform, proc.platform)
  assert.equal(real.env, proc.env)
  assert.equal(real.execPath, proc.execPath)
  assert.equal(real.tmpdir, tmpdir())
  assert.equal(real.path.join, path.join)
  assert.equal(real.path.dirname, path.dirname)
  assert.equal(real.path.delimiter, path.delimiter)
  assert.equal(realMachine(), real)
  assert.equal(machine(), real)
})

test('[platform/Machine] useMachine swaps the machine and restore puts back the same one and the ccswap override', async () => {
  const real = realMachine()
  // An existing file stands in for a ccswap uv put elsewhere.
  await on(real, async () => {
    setCcswapPath(real.execPath)
    assert.equal(findCcswap(), real.execPath)
    const fake = fakeMachine({})
    const restore = useMachine(fake)
    assert.equal(machine(), fake)
    assert.equal(findCcswap(), null, 'the override is reset on the fake machine')
    restore()
    assert.equal(machine(), real)
    assert.equal(findCcswap(), real.execPath, 'restore brings the override back')
  })
  assert.equal(machine(), real)
})

test('[platform/testkit] linuxBox: ccswap, mappings, accounts and run support come from the fake machine', async () => {
  const box = linuxBox({
    accounts: { claude: [{ email: 'b@x.com', active: true }, { email: 'c@x.com', needsRelogin: true }], codex: [{ email: 'codex@x.com' }] },
    claudeBindings: { '/home/u/DEV/client': 'b@x.com' }
  })
  await on(box, async () => {
    assert.equal(findCcswap(), '/home/u/.local/bin/ccswap')
    assert.deepEqual(await readMappings(), [{ path: '/home/u/DEV/client', email: 'b@x.com' }])
    const all = await ccswapAccounts()
    assert.deepEqual(all?.claude.map((a) => [a.number, a.email, a.active, a.needsRelogin]), [
      [1, 'b@x.com', true, false],
      [2, 'c@x.com', false, true]
    ])
    assert.deepEqual(all?.codex.map((a) => a.email), ['codex@x.com'])
    assert.deepEqual(await ccswapRunSupport(), { claude: true, codex: true, agy: false })
  })
  assert.deepEqual(box.unexpected, [])
})

test('[platform/testkit] the fake Orca CLI and git answer in the shapes system.ts parses', async () => {
  const box = linuxBox({
    orcaCli: true,
    workspaces: [
      { id: 'w2', path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot' },
      { id: 'bot', path: '/home/u/.orca/bots/pm', name: 'PM bot' }
    ],
    gitRoots: { '/home/u/orca/ws/goby': '/home/u/DEV/goby' }
  })
  await on(box, async () => {
    const cli = '/opt/Orca/resources/bin/orca-ide'
    assert.deepEqual(await showWorktree(cli, 'id:w2', 1000), { id: 'w2', path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot' })
    assert.equal(await showWorktree(cli, 'id:nope', 1000), null)
    assert.deepEqual(await listWorktreeIds(cli), ['w2', 'bot'])
    assert.equal(await gitRootOf('/home/u/orca/ws/goby'), '/home/u/DEV/goby')
    assert.equal(await gitRootOf('/home/u/.orca/bots/pm'), null)
  })
  assert.deepEqual(box.unexpected, [])
})

test('[platform/testkit] run() kills a command slower than its timeout', async () => {
  const box = fakeMachine({ bins: ['/usr/bin/slow'], commands: [{ match: 'slow', stdout: 'late', delayMs: 500 }] })
  const r = await on(box, () => run('/usr/bin/slow', [], 30))
  assert.equal(r.code, null)
  assert.match(r.stderr, /timed out after 30 ms/)
  assert.equal(box.children.length, 1)
  assert.equal(box.children[0].killed, true)
})

test('[platform/testkit] a command nobody scripted answers 127 and is recorded as unexpected', async () => {
  const box = fakeMachine({})
  const r = await on(box, () => run('/usr/bin/nope', ['--x'], 1000))
  assert.equal(r.code, 127)
  assert.deepEqual(box.unexpected, ['nope --x'])
  assert.equal(box.calls.length, 1)
})

test('[platform/testkit] winBox: Windows paths and .exe names', async () => {
  const box = winBox()
  await on(box, () => {
    assert.equal(machine().platform, 'win32')
    assert.equal(findCcswap(), 'C:\\Users\\me\\.local\\bin\\ccswap.exe')
  })
})

test('[platform/testkit] fake timers only run when the test fires them', () => {
  const box = fakeMachine({})
  const seen: string[] = []
  box.timers.setTimeout(() => seen.push('once'), 15_000)
  const every = box.timers.setInterval(() => seen.push('tick'), 30_000)
  box.timers.fire(14_999)
  assert.deepEqual(seen, [])
  box.timers.fire(1)
  assert.deepEqual(seen, ['once'])
  box.timers.fire(60_000)
  assert.deepEqual(seen, ['once', 'tick', 'tick'])
  box.timers.clear(every)
  box.timers.fire(60_000)
  assert.deepEqual(seen, ['once', 'tick', 'tick'])
})

test('[platform/testkit] mountRouter runs the worker on the fake machine, and close() puts the real one back', async () => {
  const box = linuxBox({ accounts: { claude: [{ email: 'b@x.com' }] }, claudeBindings: { '/home/u/DEV/client': 'b@x.com' } })
  const router = await mountRouter(box)
  try {
    assert.equal(machine(), box)
    const hook = await fireHook(router.worker, { agent: 'opencode', workspaceId: 'w1', workspaceKind: 'worktree', command: 'opencode', env: {} })
    assert.equal(hook.decision.kind, 'continue')
    assert.ok(hook.ms >= 0)
    const s = await router.worker.request('state.get', { workspaceId: null })
    assert.equal(s.health.ccswap, true)
    await waitFor(() => box.calls.some((c) => c.line === 'ccswap list --json'))
  } finally {
    await router.close()
  }
  assert.equal(machine(), realMachine())
  assert.deepEqual(box.unexpected, [])
  assert.deepEqual(router.worker.refusals, [])
})

test('[platform/testkit] deferred and waitFor', async () => {
  const d = deferred<number>()
  let got = 0
  void d.promise.then((n) => (got = n))
  d.resolve(7)
  await waitFor(() => got === 7)
  await assert.rejects(waitFor(() => false, 30), /waitFor/)
})
