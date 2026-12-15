// Q6: the launch hook's 1.3 s budget covers the workspace, its parents and their git lookups
// (launch/啟動agent前改寫指令.feature). These run on real time, as Orca's 2 s hook deadline does:
// they only assert an upper bound. Hooks of one Example are fired together, so the file stays short.
import { afterEach, assert, test } from 'orca/testing'
import { finish, fireHook, launches, linuxBox, mountRouter, routerReady, waitFor, worktreeShowJson, type BoxWorkspace, type Router, type Script } from './testkit'
import type { LaunchRow } from './protocol'

let router: Router | undefined
afterEach(() => router?.close())

const CCSWAP = '/home/u/.local/bin/ccswap'
const GROUP = '[launch/啟動agent前改寫指令]'
const RULE = '查 workspace 路徑與上下層（含每個 workspace 的 git 查詢）共用 1.3 秒預算'
const BINDINGS = { '/home/u/DEV/client': 'b@x.com', '/home/u/.orca/bots/pm': 'c@x.com' }
const ACCOUNTS = { claude: [{ email: 'b@x.com' }, { email: 'c@x.com' }] }
const BOT: BoxWorkspace = { id: 'bot', path: '/home/u/.orca/bots/pm', name: 'PM bot' }
/** What the topology already knows: w2 and w5 were dispatched by `bot`, which it does not know. */
const KNOWN: BoxWorkspace[] = [
  { id: 'w2', path: '/home/u/orca/ws/goby', name: 'goby', parent: 'id:bot' },
  { id: 'w5', path: '/home/u/DEV/client', name: 'client', parent: 'id:bot' }
]

const show = (w: BoxWorkspace, delayMs = 0): Script => ({ match: `orca-ide worktree show --worktree id:${w.id} --json`, stdout: worktreeShowJson(w), delayMs })
const git = (path: string, root: string, delayMs: number): Script => ({
  match: `git -C ${path} rev-parse --path-format=absolute --git-common-dir`,
  stdout: `${root}/.git\n`,
  delayMs
})

async function mount(commands: Script[]): Promise<Router> {
  router = await mountRouter(linuxBox({ accounts: ACCOUNTS, claudeBindings: BINDINGS, orcaCli: true, workspaces: [], commands }), { known: KNOWN })
  await routerReady(router)
  return router
}

const launch = (r: Router, workspaceId: string) => fireHook(r.worker, { agent: 'claude', workspaceId, workspaceKind: 'worktree', command: 'claude', env: {} })
const command = (d: Awaited<ReturnType<typeof launch>>['decision']) => (d.kind === 'continue' ? d.event.command : `(${d.kind})`)
const rowOf = async (r: Router, id: string, count: number): Promise<LaunchRow> => (await launches(r, count)).find((x) => x.workspaceId === id)!
const later = <T>(ms: number, fn: () => Promise<T>) => new Promise<void>((resolve) => setTimeout(resolve, ms)).then(fn)

test(`${GROUP} ${RULE} — 上層查詢逾時時紀錄註明；自己有直接綁定時不註明（ASM-3）`, async () => {
  const r = await mount([show(BOT, 3000)])
  const [w2, w5] = await Promise.all([launch(r, 'w2'), later(50, () => launch(r, 'w5'))])
  assert.ok(w2.ms < 2000, `hook took ${w2.ms} ms`)
  assert.ok(w5.ms < 2000, `hook took ${w5.ms} ms`)
  assert.equal(command(w2.decision), 'claude')
  assert.equal(command(w5.decision), `${CCSWAP} run b@x.com --`)
  const a = await rowOf(r, 'w2', 2)
  const b = await rowOf(r, 'w5', 2)
  assert.deepEqual({ source: a.source, detail: a.detail }, { source: 'default', detail: 'Orca 預設帳號輪替（上層查詢逾時）' })
  assert.deepEqual({ source: b.source, detail: b.detail }, { source: 'direct', detail: '直接綁定此目錄' })
  // The CLI is still answering about `bot` in the background; no need to wait for it here.
  for (const c of r.machine.children) c.kill()
  await finish(r)
})

test(`${GROUP} ${RULE} — git 查詢很慢時不讓 hook 超過 Orca 的 2 秒；背景查完才寫進 topology（R6）`, async () => {
  const w9: BoxWorkspace = { id: 'w9', path: '/home/u/DEV/client/w9', name: 'w9' }
  const w10: BoxWorkspace = { id: 'w10', path: '/home/u/DEV/client/w10', name: 'w10' }
  const r = await mount([show(w9), show(w10), git(w9.path, '/home/u/DEV/site', 3000), git(w10.path, '/home/u/DEV/site', 1500)])
  const [a, b] = await Promise.all([launch(r, 'w9'), later(50, () => launch(r, 'w10'))])
  for (const h of [a, b]) {
    assert.ok(h.ms < 2000, `hook took ${h.ms} ms`)
    assert.equal(command(h.decision), `${CCSWAP} run b@x.com --`)
  }
  assert.equal((await rowOf(r, 'w9', 2)).source, 'ancestor')
  // Until git answers, the workspace is only provisional: not saved.
  const saved = () => (r.host.data().storage.topology ?? {}) as Record<string, { gitRoot: string | null }>
  assert.ok(!('w10' in saved()) && !('id:w10' in saved()), 'a provisional node is not saved')
  await waitFor(() => saved()['w10']?.gitRoot === '/home/u/DEV/site', 2500)
  // git for w9 never answers in time: once it gives up, w9 is recorded without a repo.
  r.machine.children.find((c) => c.call.args[1] === w9.path)!.kill()
  await waitFor(() => 'w9' in saved() && saved()['w9'].gitRoot === null)
  await finish(r)
})

test(`${GROUP} ${RULE} — 上層都在預算內查完時紀錄不註明（對照）`, async () => {
  const r = await mount([show(BOT)])
  const h = await launch(r, 'w2')
  assert.equal(command(h.decision), `${CCSWAP} run c@x.com --`)
  const row = await rowOf(r, 'w2', 1)
  assert.equal(row.source, 'inherited')
  assert.ok(!row.detail.includes('逾時'), row.detail)
  await finish(r)
})
