// Topology (src/topology.ts): who dispatched which workspace, remembered from `orca worktree show`.
// Covers what the orca-events features (新workspace建立 / workspace移除) and the launch hook rely on;
// the fake machine plays the Orca CLI and git.
import { afterEach, assert, test } from 'orca/testing'
import { useMachine } from './system'
import { Topology, type Node } from './topology'
import { linuxBox, type BoxWorkspace, type FakeMachine } from './testkit'

let restore: (() => void) | undefined
afterEach(() => restore?.())

const CLI = '/opt/Orca/resources/bin/orca-ide'

function setup(workspaces: BoxWorkspace[], gitRoots: Record<string, string> = {}): { m: FakeMachine; t: Topology } {
  const m = linuxBox({ orcaCli: true, workspaces, gitRoots })
  restore = useMachine(m)
  return { m, t: new Topology(async () => CLI) }
}
const node = (id: string, path: string, parent: string | null = null): Node => ({ id, path, name: id, parent, gitRoot: null, at: 0 })

const GROUP = '[orca-events/workspace移除]'
const CREATED = '[orca-events/新workspace建立]'

test(`${CREATED} 同一個 workspace 同時被查詢時共用同一次查詢 — Topology.fetch`, async () => {
  const { m, t } = setup([{ id: 'w5', path: '/home/u/orca/ws/goby', name: 'goby' }])
  const [a, b] = await Promise.all([t.fetch('id:w5'), t.fetch('id:w5')])
  assert.equal(a, b)
  assert.equal(m.calls.filter((c) => c.line.startsWith('orca-ide worktree show')).length, 1)
  assert.deepEqual(m.unexpected, [])
})

test(`${CREATED} 查詢失敗時不記錄任何東西 — Orca CLI 不認得這個 workspace`, async () => {
  const { m, t } = setup([])
  assert.equal(await t.fetch('id:nope'), null)
  assert.equal(t.size, 0)
  assert.deepEqual(m.unexpected, [])
})

test(`${CREATED} 記錄 workspace 時一併記下原 repo，並同時以 selector 與 id 兩個 key 查得到`, async () => {
  const { t } = setup([{ id: 'w5', path: '/home/u/orca/ws/fish', name: 'fish' }], { '/home/u/orca/ws/fish': '/home/u/DEV/client' })
  const n = await t.fetch('id:w5')
  assert.equal(n?.gitRoot, '/home/u/DEV/client')
  assert.equal(t.get('w5'), n)
  assert.equal(t.get('id:w5'), n)
  assert.equal(t.size, 1)
  assert.deepEqual(Object.keys(t.snapshot()).sort(), ['id:w5', 'w5'])
})

test(`${GROUP} 移除時以 selector 與 id 記下的所有紀錄都被清掉，其他 workspace 不受影響 — 抓回來的節點`, async () => {
  const { t } = setup([
    { id: 'w5', path: '/home/u/w5' },
    { id: 'w6', path: '/home/u/w6' }
  ])
  await t.fetch('id:w5')
  await t.fetch('id:w6')
  t.forget('w5')
  assert.deepEqual(Object.keys(t.snapshot()).sort(), ['id:w6', 'w6'])
  t.forget('never-seen')
  assert.equal(t.size, 1)
})

test(`${GROUP} 被移除的上層查不到，派出的 worker 不再沿用它 — places 少了上層`, () => {
  const t = new Topology(async () => null)
  t.load({ w2: node('w2', '/home/u/orca/ws/goby', 'id:bot'), bot: node('bot', '/home/u/.orca/bots/pm') })
  assert.equal(t.places('w2', []).parents.length, 1)
  t.forget('bot')
  const p = t.places('w2', [])
  assert.equal(p.self?.path, '/home/u/orca/ws/goby')
  assert.deepEqual(p.parents, [])
})

test(`[routing/帳號解析優先序] places 最多往上回傳 3 層，未知的 workspace 回傳 null`, () => {
  const t = new Topology(async () => null)
  t.load({
    z: node('z', '/z', 'id:a'),
    a: node('a', '/a', 'id:b'),
    b: node('b', '/b', 'id:c'),
    c: node('c', '/c', 'id:d'),
    d: node('d', '/d')
  })
  assert.deepEqual(t.places('z', []).parents.map((p) => p.path), ['/a', '/b', '/c'])
  assert.deepEqual(t.places('d', []).parents, [])
  assert.deepEqual(t.places('ghost', []), { self: null, parents: [] })
})

test(`[routing/路徑比對] places 以 bot 資料夾判定 bot 名稱 — ~/.orca/bots/<slug>/ 底下屬於該 bot`, () => {
  const t = new Topology(async () => null)
  t.load({ b: node('b', '/home/u/.orca/bots/pm/work') })
  const bots = [{ slug: 'pm', name: 'PM bot', path: '/home/u/.orca/bots/pm' }]
  assert.equal(t.places('b', []).self?.botName, null)
  // botSlugOf uses the machine's home: a Linux fake with /home/u.
  restore = useMachine(linuxBox())
  assert.equal(t.places('b', bots).self?.botName, 'PM bot')
})

test(`${CREATED} ensureChain 依序查出 workspace 與它的上層，最多 3 層 — 預算內查完`, async () => {
  const ws: BoxWorkspace[] = [
    { id: 'z', path: '/z', parent: 'id:a' },
    { id: 'a', path: '/a', parent: 'id:b' },
    { id: 'b', path: '/b', parent: 'id:c' },
    { id: 'c', path: '/c', parent: 'id:d' },
    { id: 'd', path: '/d' }
  ]
  const { m, t } = setup(ws)
  await t.ensureChain('z', 4000)
  assert.deepEqual(t.places('z', []).parents.map((p) => p.path), ['/a', '/b', '/c'])
  assert.equal(t.get('d'), undefined, '第 4 層以上不查')
  assert.deepEqual(m.unexpected, [])
})

const LAUNCH = '[launch/啟動agent前改寫指令]'

test(`${LAUNCH} 上下層共用預算：時限內沒查完的上層當作不存在 — ensureChain 回報 timedOut`, async () => {
  const { m, t } = setup([
    { id: 'z', path: '/z', parent: 'id:a' },
    { id: 'a', path: '/a' }
  ])
  m.script({ match: 'orca-ide worktree show --worktree id:a --json', stdout: '{}', delayMs: 1000 })
  assert.deepEqual(await t.ensureChain('z', 300), { timedOut: true })
  assert.deepEqual(t.places('z', []).parents, [])
  for (const c of m.children) c.kill()
})

test(`${LAUNCH} 上下層共用預算：git 還沒回來時只有暫定節點，不進 snapshot — 暫定節點`, async () => {
  const { m } = setup([{ id: 'z', path: '/z' }])
  m.script({ match: 'git -C /z rev-parse --path-format=absolute --git-common-dir', stdout: '/repo/.git\n', delayMs: 400 })
  let late = 0
  const t2 = new Topology(async () => CLI, () => late++)
  assert.deepEqual(await t2.ensureChain('z', 200), { timedOut: true })
  assert.deepEqual({ path: t2.get('z')?.path, gitRoot: t2.get('z')?.gitRoot }, { path: '/z', gitRoot: null })
  assert.deepEqual(t2.snapshot(), {})
  await new Promise((resolve) => setTimeout(resolve, 400))
  assert.equal(t2.get('z')?.gitRoot, '/repo')
  assert.deepEqual(Object.keys(t2.snapshot()).sort(), ['id:z', 'z'])
  assert.equal(late, 1, 'the late answer is reported (the worker saves the topology then)')
  for (const c of m.children) c.kill()
})
