// The worker. It stays up while the plugin is on (it has a hook), and:
//  - gets the machine ready by itself: installs ccswap when it is missing and puts the logins
//    already there into it (setup.ts);
//  - before Orca starts an agent anywhere (new tab, workspace create, CLI, automation,
//    orchestration: dispatched workers too), works out the account for that agent's provider
//    (Claude Code, Codex, Antigravity) and rewrites the launch to run as it through ccswap
//    (command.ts); Claude also gets CLAUDE_ROUTER_ACCOUNT, for a router script;
//  - answers the panel: what is bound where, and binds / unbinds.
import type { OrcaWorkerApi } from 'orca/worker'
import type { JsonValue } from 'orca/host'
import './protocol'
import type { AccountRow, BotRow, CurrentRow, LaunchRow, ProjectRow, ProviderState, RemoteRow, RouterState, WorkspaceRow } from './protocol'
import { UNKNOWN_WORKSPACE_NOTE, findRemote, localHosts, remoteAdvice, remoteHosts, type LocalRow } from './remote'
import { wrapCommand } from './command'
import { Bindings } from './bindings'
import { PROVIDERS, isProvider, providerForAgent, providerLabel, type Provider } from './providers'
import { accountWarning, describe, isAbsolutePath, resolveAccount, type DeepseekRules, type Resolution } from './resolve'
import { Setup } from './setup'
import {
  ccswapAccounts,
  ccswapRunSupport,
  claudeLogin,
  findCcswap,
  findCli,
  findClaude,
  findOrcaCli,
  gitRootOf,
  listWorktreeIds,
  machine,
  readAccounts,
  realMachine,
  readBots,
  readDeepseek,
  routerHealth,
  type Bot,
  type ClaudeLogin,
  type MachineTimers,
  type RouterHealth
} from './system'
import { Topology, placeOf, type Node, type Snapshot } from './topology'

const TOPOLOGY_KEY = 'topology'
const LAUNCHES_KEY = 'launches'
/** The last run support detected (Q8): used at start-up until the background detection answers. */
const RUN_SUPPORT_KEY = 'runSupport'
const MAX_LAUNCHES = 50
/** Most of the hook's 2 s goes to asking Orca about a workspace it has not seen yet. */
const HOOK_LOOKUP_MS = 1300
const STATUS_ID = 'account'
/** When the worker last tried to install ccswap by itself; at most once a day after a failure. */
const AUTO_INSTALL_KEY = 'autoInstallAt'
const DAY_MS = 24 * 60 * 60_000
const posix = () => machine().platform !== 'win32'

const NO_RULES: DeepseekRules = { paths: [], bots: [] }

/** A stored run support, or null when it is missing or not `{ claude, codex, agy }` booleans. */
function storedRunSupport(v: unknown): Record<Provider, boolean> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  return PROVIDERS.every((p) => typeof o[p.id] === 'boolean') ? { claude: o.claude === true, codex: o.codex === true, agy: o.agy === true } : null
}

interface Cache {
  accounts: Record<Provider, AccountRow[]>
  /** Where each list came from: nothing read yet, ccswap's sequence.json (Claude, no relogin
   *  state) or `ccswap list`. No warnings about an account before its list is known (ASM-5). */
  accountsFrom: Record<Provider, 'none' | 'sequence' | 'ccswap'>
  runSupport: Record<Provider, boolean>
  installed: Record<Provider, boolean>
  bots: Bot[]
  deepseek: DeepseekRules
  /** The router script's state: DeepSeek rules only count when one is installed (Q3). */
  router: RouterHealth
  focused: string | null
  scanning: boolean
  login: ClaudeLogin
  loginAt: number
}

interface StatusView {
  text: string
  tone: 'neutral' | 'accent' | 'warning'
  tooltip: string
}

/** The long-lived timers, with the timer API that made them (deactivate clears through it). */
let timers: { api: MachineTimers; handles: unknown[] } | null = null
/** The running worker's setup jobs: deactivate cancels the one in progress (Q16). */
let live: { setup: Setup } | null = null

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const cache: Cache = {
    accounts: { claude: [], codex: [], agy: [] },
    accountsFrom: { claude: 'none', codex: 'none', agy: 'none' },
    runSupport: { claude: true, codex: false, agy: false },
    installed: { claude: false, codex: false, agy: false },
    bots: [],
    deepseek: NO_RULES,
    router: { state: 'none', detail: '' },
    focused: null,
    scanning: false,
    login: { found: false, loggedIn: false, email: null },
    loginAt: 0
  }
  let cliPath: string | null | undefined
  const cli = async () => (cliPath !== undefined ? cliPath : (cliPath = await findOrcaCli()))
  // A lookup that outlived the launch hook's budget is saved once it is done (Q6).
  const topology = new Topology(cli, () => saveTopology())
  const bindings = new Bindings(orca.storage)
  const changed = () => orca.panels.post('state.changed', { at: Date.now() })
  const saveTopology = () => void orca.storage.set(TOPOLOGY_KEY, topology.snapshot() as unknown as JsonValue).catch(() => {})

  let lastJobStatus: string | null = null
  const setup = new Setup(() => {
    changed()
    const status = setup.view?.status ?? null
    if (lastJobStatus === 'running' && status !== 'running') {
      // A step ended: ccswap, its accounts or the login may have changed.
      cache.loginAt = 0
      void reloadAll().then(changed).catch(() => {})
    }
    lastJobStatus = status
  })
  live = { setup }

  // ------------------------------------------------------------------ workspaces on other hosts
  let remotes: RemoteRow[] = []
  /** This machine's rows of the same list: they tell a same-path workspace here from one there (Q10). */
  let locals: LocalRow[] = []
  let remotesAt = 0

  /** Re-reads which workspaces are on another host (at most every `maxAgeMs`). */
  async function refreshRemotes(maxAgeMs: number): Promise<void> {
    if (Date.now() - remotesAt < maxAgeMs || !orca.host.has('workspace.list')) return
    try {
      const res = await orca.host.call('workspace.list', {})
      remotes = remoteHosts(res.workspaces)
      locals = localHosts(res.workspaces)
      remotesAt = Date.now()
    } catch {
      // Keep what was known.
    }
  }

  async function remoteOf(workspaceId: string, maxAgeMs: number): Promise<RemoteRow | null> {
    if (!findRemote(remotes, workspaceId, locals)) await refreshRemotes(maxAgeMs)
    return findRemote(remotes, workspaceId, locals)
  }

  /** DeepSeek rules apply to Claude only, and only through a router script (`ok` or `outdated`):
   *  without one nothing would start DeepSeek, so the binding below is what really runs. */
  const rulesFor = (provider: Provider): DeepseekRules => (provider === 'claude' && cache.router.state !== 'none' ? cache.deepseek : NO_RULES)

  /** The warning for a bound account (Q5), or null. */
  const warningFor = (provider: Provider, email: string | null): string | null =>
    accountWarning(email, cache.accountsFrom[provider] === 'none' ? null : cache.accounts[provider])

  // ------------------------------------------------------------------ workspaces only workspace.list knows (Q2)
  /** Filled in from workspace.list when the topology has no node: no parent (only the Orca CLI
   *  knows those). Kept in memory only, never in the topology or storage, so that a later CLI
   *  answer still gets asked for (and brings the parents). */
  const listed = new Map<string, Node>()

  /** This machine's workspace.list row for a hook / readContext id (ASM-2: same id, or `::<path>`). */
  const localRowOf = (workspaceId: string): LocalRow | null =>
    locals.find((l) => l.id === workspaceId || (!!l.path && workspaceId.endsWith(`::${l.path}`))) ?? null

  /** When the topology has no node for the workspace, its path from workspace.list (with its git
   *  root, asked within what is left until `deadline`). */
  async function fallbackPlace(workspaceId: string, deadline: number): Promise<void> {
    if (topology.get(workspaceId)) return
    await refreshRemotes(30_000)
    const row = localRowOf(workspaceId)
    if (!row) {
      listed.delete(workspaceId)
      return
    }
    const had = listed.get(workspaceId)
    if (had && had.path === row.path) return
    const gitRoot = await gitRootOf(row.path, Math.max(150, deadline - Date.now()))
    listed.set(workspaceId, { id: workspaceId, path: row.path, name: row.name, parent: null, gitRoot, at: Date.now() })
  }

  /** The workspace and its parents: from the topology, else (no parents) from workspace.list. */
  const placesOf = (workspaceId: string) => {
    const known = topology.places(workspaceId, cache.bots)
    if (known.self) return known
    const node = listed.get(workspaceId)
    return { self: node ? placeOf(node, cache.bots) : null, parents: [] }
  }

  const resolveFor = (provider: Provider, workspaceId: string): { res: Resolution; ws: WorkspaceRow } | null => {
    const { self, parents } = placesOf(workspaceId)
    if (!self) return null
    const res = resolveAccount(self, parents, bindings.get(provider), rulesFor(provider))
    return { res, ws: { workspaceId, name: self.name ?? null, path: self.path, gitRoot: self.gitRoot ?? null } }
  }

  // ------------------------------------------------------------------ reading the machine

  async function reloadLocal(): Promise<void> {
    const [, bots, deepseek, claudeAccounts, router] = await Promise.all([bindings.load(), readBots(), readDeepseek(), readAccounts(), routerHealth()])
    cache.bots = bots
    cache.deepseek = deepseek
    cache.router = router
    // Before the first `ccswap list` answers, ccswap's sequence.json lists Claude accounts.
    if (!cache.accounts.claude.length) cache.accounts.claude = claudeAccounts
    if (cache.accountsFrom.claude === 'none' && claudeAccounts.length) cache.accountsFrom.claude = 'sequence'
  }

  /** The stored run support equals cache.runSupport (so an unchanged detection writes nothing). */
  let runSupportSaved = false

  async function reloadAccounts(): Promise<void> {
    const all = await ccswapAccounts()
    if (all) {
      cache.accounts = all
      cache.accountsFrom = { claude: 'ccswap', codex: 'ccswap', agy: 'ccswap' }
    }
    const support = await ccswapRunSupport()
    const changedSupport = PROVIDERS.some((p) => support[p.id] !== cache.runSupport[p.id])
    cache.runSupport = support
    // Without ccswap nothing was detected: keep the last real answer for the next start.
    if (findCcswap() && (changedSupport || !runSupportSaved)) {
      runSupportSaved = true
      void orca.storage.set(RUN_SUPPORT_KEY, support).catch(() => (runSupportSaved = false))
    }
    cache.installed = { claude: (await findClaude()) !== null, codex: findCli('codex') !== null, agy: findCli('agy') !== null }
  }

  async function reloadAll(): Promise<void> {
    await reloadLocal()
    await reloadAccounts()
  }

  async function freshLogin(): Promise<ClaudeLogin> {
    if (Date.now() - cache.loginAt > 60_000) {
      cache.login = await claudeLogin()
      cache.loginAt = Date.now()
    }
    return cache.login
  }

  /** Installs ccswap unasked when it is missing (once a day at most after a failure), and adds
   *  the logins already on the machine to ccswap when they are not there yet. */
  async function autoSetup(): Promise<void> {
    // Never under `orca plugin test` (node:test sets NODE_TEST_CONTEXT): tests must not
    // install anything or change ccswap. On a fake machine (testkit) its own env decides, since
    // all it can reach is the fake spawn; on any other machine the real process's env counts too.
    const env = machine().env
    const underTest = !!env.NODE_TEST_CONTEXT || (!machine().fake && !!realMachine().env.NODE_TEST_CONTEXT)
    if (setup.busy || underTest || env.AGENT_ACCOUNT_ROUTER_NO_AUTOSETUP || env.CLAUDE_ACCOUNT_ROUTER_NO_AUTOSETUP) return
    if (!findCcswap()) {
      const last = await orca.storage.get(AUTO_INSTALL_KEY).catch(() => null)
      if (typeof last === 'number' && Date.now() - last < DAY_MS) return
      await orca.storage.set(AUTO_INSTALL_KEY, Date.now()).catch(() => {})
      orca.log('ccswap is missing: installing it')
      await setup.install()
      return
    }
    let added = false
    if (await setup.importCurrentQuietly(cache.accounts.claude.map((a) => a.email))) {
      orca.log('added the current Claude Code login to ccswap')
      added = true
    }
    if (await setup.importCodexQuietly(cache.accounts.codex.length)) {
      orca.log('added the current Codex login to ccswap')
      added = true
    }
    if (added) {
      cache.loginAt = 0
      await reloadAll()
      changed()
    }
  }

  async function scan(all: boolean): Promise<void> {
    if (cache.scanning) return
    cache.scanning = true
    try {
      const path = await cli()
      const ids = path ? await listWorktreeIds(path) : []
      await topology.refreshAll(all ? ids : ids.filter((id) => !topology.get(id)))
      saveTopology()
    } finally {
      cache.scanning = false
      changed()
    }
  }

  /** What the status bar shows for the focused workspace. */
  async function computeStatus(): Promise<StatusView> {
    const id = cache.focused
    const remote = id ? await remoteOf(id, 5_000) : null
    if (remote) return { text: '帳號：由遠端決定', tone: 'warning', tooltip: remoteAdvice(remote) }
    if (id) await topology.ensureChain(id, 3000)
    const parts: string[] = []
    const tips: string[] = []
    let bound = false
    for (const p of PROVIDERS) {
      if (!id || !cache.runSupport[p.id]) continue
      const r = resolveFor(p.id, id)
      if (!r) continue
      if (r.res.source === 'deepseek') parts.push(`${p.label}: DeepSeek`)
      else if (r.res.email) {
        parts.push(`${p.label}: ${r.res.email.split('@')[0]}`)
        bound = true
      }
      tips.push(`${p.label}：${r.res.email ?? (r.res.source === 'deepseek' ? 'DeepSeek' : '預設')}（${describe(r.res)}）`)
    }
    return { text: parts.length ? parts.join(' · ') : '帳號：預設', tone: bound ? 'accent' : 'neutral', tooltip: tips.join('\n') || 'Agent 帳號路由' }
  }

  /** The status bar Orca last accepted (JSON), so the 30 s re-read sends only a change (Q19). */
  let lastStatus: string | null = null

  /** `onlyIfChanged`: the 30 s re-read (ASM-9); focus changes, bind / unbind and start-up always send. */
  async function updateStatusBar(onlyIfChanged = false): Promise<void> {
    const view = await computeStatus()
    const key = JSON.stringify(view)
    if (onlyIfChanged && key === lastStatus) return
    try {
      await orca.host.call('statusBar.update', { id: STATUS_ID, ...view })
      lastStatus = key
    } catch {
      // Not shown: the next re-read tries again.
    }
  }

  /** Launch-record writes, one after another: agents launched together would otherwise each
   *  read the same list and the last write would drop the others' rows. */
  let launchWrites: Promise<void> = Promise.resolve()

  /** Queues the read → prepend → write of one launch record; a failed write does not stop the queue. */
  function appendLaunch(row: LaunchRow): Promise<void> {
    const write = launchWrites.then(async () => {
      const prev = await orca.storage.get(LAUNCHES_KEY)
      const list = Array.isArray(prev) ? (prev as unknown as LaunchRow[]) : []
      await orca.storage.set(LAUNCHES_KEY, [row, ...list].slice(0, MAX_LAUNCHES) as unknown as JsonValue)
      changed()
    })
    launchWrites = write.catch((err: unknown) => orca.log(`launch record not saved: ${err instanceof Error ? err.message : String(err)}`))
    return write
  }

  function providerNote(p: Provider): string | null {
    if (!findCcswap()) return null
    if (p === 'agy' && !cache.runSupport.agy) {
      return 'ccswap 目前只能切換 Antigravity 全機共用的登入，沒有「單一程序用指定帳號」的 agy run，所以無法依目錄綁定。ccswap 之後支援時這裡會自動啟用。'
    }
    if (p === 'codex' && !cache.runSupport.codex) return '這版 ccswap 沒有 codex run；請更新 ccswap（ccswap upgrade）。'
    if (p === 'codex') return 'Codex 的目錄綁定存在 plugin 裡（ccswap 沒有 Codex 的 map）；只對 Orca 啟動的 Codex 生效。'
    return null
  }

  async function state(workspaceId: string | null): Promise<RouterState> {
    await reloadLocal()
    let workspace: WorkspaceRow | null = null
    let workspaceNote: string | null = null
    const remote = workspaceId ? await remoteOf(workspaceId, 0) : null
    if (remote) {
      workspaceNote = remoteAdvice(remote)
    } else if (workspaceId) {
      const deadline = Date.now() + 4000
      await topology.ensureChain(workspaceId, deadline - Date.now())
      await fallbackPlace(workspaceId, deadline)
      workspace = resolveFor('claude', workspaceId)?.ws ?? null
      if (!workspace) workspaceNote = UNKNOWN_WORKSPACE_NOTE
    } else {
      workspaceNote = '目前沒有聚焦的 workspace'
    }

    const providers: ProviderState[] = PROVIDERS.map((p) => {
      const r = workspace ? resolveFor(p.id, workspace.workspaceId) : null
      const current: CurrentRow | null = r ? { source: r.res.source, email: r.res.email, matchedPath: r.res.matchedPath, detail: describe(r.res), warning: warningFor(p.id, r.res.email) } : null
      return {
        id: p.id,
        label: p.label,
        supported: findCcswap() !== null && cache.runSupport[p.id],
        note: providerNote(p.id),
        installed: cache.installed[p.id],
        accounts: cache.accounts[p.id],
        bindings: [...bindings.get(p.id)].sort((a, b) => a.path.localeCompare(b.path)),
        current
      }
    })

    const deepseekBots = rulesFor('claude').bots
    const bots: BotRow[] = cache.bots.map((b) => ({ ...b, deepseek: deepseekBots.includes(b.name) }))
    let projects: ProjectRow[] = []
    if (orca.host.has('project.list')) {
      try {
        const res = await orca.host.call('project.list', {})
        projects = res.projects
          .filter((p) => !p.hidden && (!p.hostId || p.hostId === 'local'))
          .map((p) => ({ id: p.id, name: p.name, path: p.path }))
          .sort((a, b) => a.name.localeCompare(b.name))
      } catch {
        projects = []
      }
    }

    const stored = await orca.storage.get(LAUNCHES_KEY)
    // reloadLocal() above has just read it.
    const router = cache.router
    const ccswap = findCcswap()
    const login = await freshLogin()
    const anyAccounts = PROVIDERS.some((p) => cache.accounts[p.id].length > 0)
    return {
      providers,
      workspace,
      workspaceNote,
      remote,
      bots,
      projects,
      launches: Array.isArray(stored) ? (stored as unknown as LaunchRow[]) : [],
      health: {
        router: router.state,
        routerDetail: router.detail,
        ccswap: ccswap !== null,
        orcaCli: (await cli()) !== null,
        orcaCliPath: await cli(),
        known: topology.size,
        scanning: cache.scanning
      },
      setup: {
        ccswap,
        claude: login,
        currentInCcswap: !!login.email && cache.accounts.claude.some((a) => a.email === login.email),
        ready: ccswap !== null && anyAccounts,
        job: setup.view
      }
    }
  }

  function checkPath(path: unknown): string {
    if (typeof path !== 'string' || !isAbsolutePath(path) || path.includes('\0')) {
      throw Object.assign(new Error('路徑必須是絕對路徑'), { code: 'invalid_params' })
    }
    const trimmed = path.replace(/[\\/]+$/, '')
    // Keep `/` and `C:\` themselves.
    return !trimmed || /^[A-Za-z]:$/.test(trimmed) ? path : trimmed
  }

  function checkProvider(provider: unknown): Provider {
    if (!isProvider(provider)) throw Object.assign(new Error('不認得的 agent'), { code: 'invalid_params' })
    return provider
  }

  // ------------------------------------------------------------------ the launch hook
  orca.hooks.on('agent.launch.before', async (event, next) => {
    const provider = providerForAgent(event.agent)
    if (!provider) return
    const deadline = Date.now() + HOOK_LOOKUP_MS
    const id = event.workspaceId
    if (!id) {
      void appendLaunch({ at: Date.now(), provider, workspaceId: null, name: null, email: null, source: 'unknown', detail: '沒有 workspace：照原樣啟動' }).catch(() => {})
      return
    }
    // A workspace on another host: this machine's bindings and ccswap path mean nothing there.
    const remote = await remoteOf(id, 30_000)
    if (remote) {
      void appendLaunch({ at: Date.now(), provider, workspaceId: id, name: remote.name, email: null, source: 'unknown', detail: `在${remote.hostLabel}：照原樣啟動，帳號由那台的 plugin 決定` }).catch(() => {})
      return
    }
    // Re-reading mappings.json keeps a binding made outside Orca (`ccswap map`) in effect at once.
    if (provider === 'claude') await bindings.reloadClaude()
    // One budget from the hook's start (ASM-4): the workspace, its parents, and their git lookups.
    const { timedOut } = await topology.ensureChain(id, deadline - Date.now())
    if (timedOut) orca.log(`launch hook: the workspace lookup for ${id} ran out of time; parents not found in time are left out`)
    await fallbackPlace(id, deadline)
    const r = resolveFor(provider, id)
    if (!r) {
      void appendLaunch({ at: Date.now(), provider, workspaceId: id, name: null, email: null, source: 'unknown', detail: '查不到 workspace：照原樣啟動' }).catch(() => {})
      return
    }
    const detail = describe(r.res)
    const ccswap = findCcswap()
    // DeepSeek and "no binding" start as Orca (or a router script) would.
    const email = r.res.source !== 'deepseek' ? r.res.email : null
    const command = email && ccswap && cache.runSupport[provider] ? wrapCommand(provider, event.command, ccswap, email, { posix: posix() }) : null
    const how = !email ? '' : command ? '' : ccswap && cache.runSupport[provider] ? '（啟動指令格式不認得，未套用）' : '（ccswap 無法替此 agent 指定帳號，未套用）'
    // A stale account is still used (ccswap reports it at start-up); the log says so (Q5, ASM-6).
    const warning = warningFor(provider, email)
    // Only where the missing parents could have changed the answer (ASM-3).
    const late = timedOut && (r.res.source === 'default' || r.res.source === 'inherited') ? '（上層查詢逾時）' : ''
    const logged = detail + late + (warning ? `（警告：${warning}）` : '') + how
    void appendLaunch({ at: Date.now(), provider, workspaceId: id, name: r.ws.name, email: command || provider === 'claude' ? r.res.email : null, source: r.res.source, detail: logged }).catch(() => {})
    void Promise.resolve().then(saveTopology)
    if (!email) return
    if (!command) {
      if (how) orca.log(`${provider} launch not rewritten: ${event.command.slice(0, 120)}`)
      // A router script installed as `claude` still honours the account.
      return provider === 'claude' ? next({ ...event, env: { ...event.env, CLAUDE_ROUTER_ACCOUNT: email, CLAUDE_ROUTER_VIA: detail } }) : undefined
    }
    const env: Record<string, string> = { ...event.env }
    if (provider === 'claude') {
      // CLAUDE_ROUTER_INNER: a router script installed as `claude` passes this one straight on.
      Object.assign(env, { CLAUDE_ROUTER_ACCOUNT: email, CLAUDE_ROUTER_VIA: detail, CLAUDE_ROUTER_INNER: '1' })
    }
    // Orca's own CODEX_HOME would win over the account ccswap sets. POSIX drops it in the command
    // (`env -u CODEX_HOME`); Windows has no such command, so the hook drops it here (Q9).
    if (provider === 'codex' && !posix()) delete env.CODEX_HOME
    return next({ ...event, command, env })
  })

  // ------------------------------------------------------------------ panel requests
  orca.panels.handle('state.get', async ({ workspaceId }) => {
    // Opening the panel is a good moment to finish setting the machine up.
    void autoSetup().catch(() => {})
    return state(workspaceId)
  })

  orca.panels.handle('bind', async ({ workspaceId, provider, path, email }) => {
    const p = checkProvider(provider)
    const dir = checkPath(path)
    // The panel greys these out too; a request sent straight to the worker must not bind either.
    if (!findCcswap() || !cache.runSupport[p]) {
      throw Object.assign(new Error(`ccswap 無法替 ${providerLabel(p)} 指定帳號，不能依目錄綁定`), { code: 'unavailable' })
    }
    if (!cache.accounts[p].some((a) => a.email === email)) {
      await reloadAccounts()
      if (!cache.accounts[p].some((a) => a.email === email)) {
        throw Object.assign(new Error(`ccswap 沒有 ${providerLabel(p)} 帳號 ${email}`), { code: 'invalid_params' })
      }
    }
    await bindings.bind(p, dir, email)
    void updateStatusBar()
    changed()
    return state(workspaceId)
  })

  orca.panels.handle('unbind', async ({ workspaceId, provider, path }) => {
    await bindings.unbind(checkProvider(provider), checkPath(path))
    void updateStatusBar()
    changed()
    return state(workspaceId)
  })

  orca.panels.handle('setup.install', async ({ workspaceId }) => {
    void setup.install().catch((err: unknown) => orca.log(`setup: ${err instanceof Error ? err.message : String(err)}`))
    return state(workspaceId)
  })

  orca.panels.handle('account.add', async ({ workspaceId, provider, email }) => {
    if (email !== undefined && email !== '' && !/^[^\s@]+@[^\s@]+$/.test(email)) {
      throw Object.assign(new Error('email 格式不對'), { code: 'invalid_params' })
    }
    await setup.addAccount(checkProvider(provider), email || undefined)
    return state(workspaceId)
  })

  orca.panels.handle('account.relogin', async ({ workspaceId, provider, number, email }) => {
    const p = checkProvider(provider)
    if (!Number.isInteger(number) || number < 1) throw Object.assign(new Error('帳號編號不對'), { code: 'invalid_params' })
    // Claude: ccswap relogin. Codex: signing in again refreshes the saved account in place, when it
    // is the same account (Q15).
    if (p === 'claude') await setup.relogin(number)
    else if (p === 'codex') await setup.reloginCodex(email)
    else await setup.addAccount(p, email)
    return state(workspaceId)
  })

  orca.panels.handle('account.importAgy', async ({ workspaceId }) => {
    void setup.importAgy().catch((err: unknown) => orca.log(`setup: ${err instanceof Error ? err.message : String(err)}`))
    return state(workspaceId)
  })

  orca.panels.handle('job.code', async ({ workspaceId, code }) => {
    if (typeof code !== 'string' || !code.trim() || code.length > 2000) {
      throw Object.assign(new Error('請貼上登入頁顯示的代碼'), { code: 'invalid_params' })
    }
    setup.sendCode(code)
    return state(workspaceId)
  })

  orca.panels.handle('job.cancel', async ({ workspaceId }) => {
    await setup.cancel()
    return state(workspaceId)
  })

  orca.panels.handle('job.dismiss', async ({ workspaceId }) => {
    setup.dismiss()
    return state(workspaceId)
  })

  orca.panels.handle('refresh', async ({ workspaceId }) => {
    cache.loginAt = 0
    await reloadAll()
    void scan(true)
    return state(workspaceId)
  })

  // ------------------------------------------------------------------ events
  orca.events.on('workspace.created', async ({ workspaceId }) => {
    // The parent may be recorded a moment after the workspace appears: ask twice.
    await topology.fetch(`id:${workspaceId}`)
    machine().timers.setTimeout(() => void topology.fetch(`id:${workspaceId}`).then(saveTopology), 3000)
    saveTopology()
  })
  orca.events.on('workspace.removed', ({ workspaceId }) => {
    topology.forget(workspaceId)
    saveTopology()
  })
  orca.events.on('workspace.changed', ({ context }) => {
    cache.focused = context?.workspaceId ?? null
    void updateStatusBar()
  })

  // ------------------------------------------------------------------ start
  topology.load((await orca.storage.get(TOPOLOGY_KEY).catch(() => null)) as unknown as Snapshot | null)
  const lastSupport = storedRunSupport(await orca.storage.get(RUN_SUPPORT_KEY).catch(() => null))
  if (lastSupport) {
    cache.runSupport = lastSupport
    runSupportSaved = true
  }
  await reloadLocal()
  try {
    cache.focused = (await orca.host.call('workspace.readContext', {}))?.workspaceId ?? null
  } catch {
    cache.focused = null
  }
  void reloadAccounts()
    .then(() => {
      changed()
      return updateStatusBar()
    })
    .catch(() => {})
  void scan(false)
  // A short wait: `orca plugin check` mounts the worker for a moment and must not set up.
  const api = machine().timers
  timers = {
    api,
    handles: [
      api.setTimeout(() => void autoSetup().catch(() => {}), 15_000),
      api.setInterval(() => void reloadLocal().then(() => updateStatusBar(true)).catch(() => {}), 30_000),
      api.setInterval(() => void reloadAccounts().then(changed).catch(() => {}), 10 * 60_000),
      api.setInterval(() => void scan(false), 5 * 60_000)
    ]
  }
}

/** Clears the timers and cancels a setup job in progress: its process is killed straight away,
 *  then its temporary folder (it holds credentials) is removed (Q16). */
export async function deactivate(): Promise<void> {
  if (timers) for (const t of timers.handles) timers.api.clear(t)
  timers = null
  const running = live
  live = null
  await running?.setup.cancel().catch(() => {})
}
