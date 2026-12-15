// Test-only: a fake machine for system.ts (`useMachine`), so worker tests never run a real
// ccswap, claude, codex, git or Orca CLI, and never read this machine's files. Orca does not
// load this file (nothing in orca-plugin.json points at it); only *.test.ts(x) import it.
//
// The fake spawn only plays back scripts. A command nobody scripted answers code 127 and is
// recorded in `machine.unexpected`, which tests assert is empty.
import { assert, mockHost, mountWorker, type HookDecision, type MockHost, type TestWorker } from 'orca/testing'
import type { JsonValue } from 'orca/host'
import type { PluginHooks } from 'orca/worker'
import { posix, win32 } from 'node:path'
import activate, { deactivate } from './worker'
import type { Provider } from './providers'
import type { LaunchRow } from './protocol'
import { useMachine, type ChildLike, type Machine, type MachineTimers, type SpawnOptions } from './system'
import type { Node, Snapshot } from './topology'

// ---------------------------------------------------------------- scripted commands

/** One spawn the fake machine saw. `line` is `<basename> <args…>` (a Windows `.exe` dropped). */
export interface Call {
  cmd: string
  args: string[]
  line: string
  cwd: string | undefined
  env: Record<string, string | undefined> | undefined
  /** What was written to the child's stdin. */
  stdin: string[]
}

export interface Reply {
  stdout?: string
  stderr?: string
  /** Exit code; default 0. */
  code?: number | null
  /** Real milliseconds before the output and exit (run()'s timeout is real time too). */
  delayMs?: number
  /** Never ends by itself: only kill() or the test (child.exit) ends it. */
  hang?: boolean
  /** Emits 'error' instead of output, as a failed spawn does. */
  error?: string
}

export interface Script extends Reply {
  /** A string matches the whole `line`; a RegExp is tested against it. */
  match: string | RegExp
  /** Computes the reply at spawn time (overrides the fixed fields it returns). */
  respond?(call: Call): Reply | void
}

class FakeStream {
  private listeners: ((chunk: { toString(): string }) => void)[] = []
  on(_event: 'data', listener: (chunk: { toString(): string }) => void): void {
    this.listeners.push(listener)
  }
  push(text: string): void {
    for (const l of this.listeners) l(text)
  }
}

/** A child that plays back its reply; the test can also drive it (write / exit). */
export class FakeChild implements ChildLike {
  readonly stdout = new FakeStream()
  readonly stderr = new FakeStream()
  readonly stdin: { write(data: string): boolean; end(): void } | null
  /** Scripted to hang: only kill() or the test ends it. */
  readonly hang: boolean
  killed = false
  exited = false
  exitCode: number | null = null
  private errorListeners: ((err: Error) => void)[] = []
  private closeListeners: ((code: number | null) => void)[] = []
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    readonly call: Call,
    reply: Reply,
    stdinPiped: boolean
  ) {
    this.stdin = stdinPiped ? { write: (data) => (call.stdin.push(data), true), end: () => {} } : null
    this.hang = reply.hang === true
    if (this.hang) return
    this.timer = setTimeout(() => {
      this.timer = null
      if (reply.error !== undefined) return this.fail(reply.error)
      this.write('stdout', reply.stdout)
      this.write('stderr', reply.stderr)
      this.exit(reply.code === undefined ? 0 : reply.code)
    }, reply.delayMs ?? 0)
  }

  get running(): boolean {
    return !this.exited
  }

  on(event: 'error', listener: (err: Error) => void): void
  on(event: 'close', listener: (code: number | null) => void): void
  on(event: 'error' | 'close', listener: ((err: Error) => void) | ((code: number | null) => void)): void {
    if (event === 'error') this.errorListeners.push(listener as (err: Error) => void)
    else this.closeListeners.push(listener as (code: number | null) => void)
  }

  write(stream: 'stdout' | 'stderr', text: string | undefined): void {
    if (text && !this.exited && !this.killed) this[stream].push(text)
  }

  exit(code: number | null): void {
    if (this.exited) return
    this.exited = true
    this.exitCode = code
    this.stopTimer()
    for (const l of this.closeListeners) l(code)
  }

  fail(message: string): void {
    if (this.exited) return
    this.exited = true
    this.stopTimer()
    for (const l of this.errorListeners) l(new Error(message))
  }

  /** As Node does: the output stops at once, 'close' (code null) follows a moment later. */
  kill(): boolean {
    if (this.exited || this.killed) return false
    this.killed = true
    this.stopTimer()
    setTimeout(() => this.exit(null), 0)
    return true
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}

// ---------------------------------------------------------------- fake timers

export interface FakeTimers extends MachineTimers {
  /** Moves the fake clock on by `ms`, running every timer that comes due, in order. */
  fire(ms: number): void
  /** Timers still waiting: how long until each runs, and its period for an interval. */
  pending(): { inMs: number; every: number | null }[]
}

function fakeTimers(): FakeTimers {
  interface Entry {
    id: number
    at: number
    every: number | null
    fn: () => void
  }
  let now = 0
  let next = 0
  const entries = new Map<number, Entry>()
  const add = (fn: () => void, ms: number, every: boolean) => {
    const id = ++next
    entries.set(id, { id, at: now + Math.max(0, ms), every: every ? Math.max(1, ms) : null, fn })
    return id
  }
  return {
    setTimeout: (fn, ms) => add(fn, ms, false),
    setInterval: (fn, ms) => add(fn, ms, true),
    clear: (handle) => void entries.delete(handle as number),
    fire(ms) {
      const end = now + ms
      for (;;) {
        let due: Entry | null = null
        for (const e of entries.values()) if (e.at <= end && (!due || e.at < due.at || (e.at === due.at && e.id < due.id))) due = e
        if (!due) break
        now = due.at
        if (due.every === null) entries.delete(due.id)
        else due.at += due.every
        due.fn()
      }
      now = end
    },
    pending: () => [...entries.values()].map((e) => ({ inMs: e.at - now, every: e.every }))
  }
}

// ---------------------------------------------------------------- the fake machine

export interface FakeSpec {
  platform?: 'linux' | 'darwin' | 'win32'
  home?: string
  env?: Record<string, string>
  /** Absolute path -> content. readdir works out folders from these paths. */
  files?: Record<string, string>
  /** Executables that exist (exists() is true; readdir lists them). */
  bins?: string[]
  /** Checked in order; the first match answers. */
  commands?: Script[]
  execPath?: string
  tmpdir?: string
}

export interface FakeMachine extends Machine {
  readonly fake: true
  readonly calls: Call[]
  /** `line`s of spawns no script matched. */
  readonly unexpected: string[]
  readonly children: FakeChild[]
  /** Change freely in a test: e.g. a `ccswap map` made outside Orca. */
  readonly files: Record<string, string>
  readonly bins: Set<string>
  /** Paths rm() was asked to remove. */
  readonly removed: string[]
  readonly timers: FakeTimers
  /** Adds a script ahead of every other one. */
  script(s: Script): void
}

const enoent = (path: string) => Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), { code: 'ENOENT' })

export function fakeMachine(spec: FakeSpec): FakeMachine {
  const platform = spec.platform ?? 'linux'
  const win = platform === 'win32'
  const path = win ? win32 : posix
  const sep = win ? '\\' : '/'
  const home = spec.home ?? (win ? 'C:\\Users\\me' : '/home/u')
  const files: Record<string, string> = { ...spec.files }
  const bins = new Set(spec.bins ?? [])
  const dirs = new Set<string>()
  const scripts: Script[] = [...(spec.commands ?? [])]
  const calls: Call[] = []
  const unexpected: string[] = []
  const children: FakeChild[] = []
  const removed: string[] = []
  let temp = 0

  const everything = () => [...Object.keys(files), ...bins, ...dirs]
  const under = (dir: string) => (dir.endsWith(sep) ? dir : dir + sep)
  const isDir = (p: string) => dirs.has(p) || everything().some((k) => k.startsWith(under(p)))

  const spawn = (cmd: string, args: string[], options: SpawnOptions): ChildLike => {
    const name = cmd.split(/[\\/]/).pop() ?? cmd
    const base = win ? name.replace(/\.exe$/i, '') : name
    const line = [base, ...args].join(' ')
    const call: Call = { cmd, args, line, cwd: options.cwd, env: options.env, stdin: [] }
    calls.push(call)
    const script = scripts.find((s) => (typeof s.match === 'string' ? s.match === line : s.match.test(line)))
    let reply: Reply
    if (script) {
      reply = { ...script, ...(script.respond?.(call) ?? {}) }
    } else {
      unexpected.push(line)
      reply = { code: 127, stderr: `fake machine: nothing scripted for "${line}"` }
    }
    const child = new FakeChild(call, reply, options.stdio?.[0] === 'pipe')
    children.push(child)
    return child
  }

  return {
    fake: true,
    platform,
    home,
    env: spec.env ?? (win ? { USERPROFILE: home, LOCALAPPDATA: path.join(home, 'AppData', 'Local'), PATH: '' } : { HOME: home, PATH: '/usr/local/bin:/usr/bin:/bin' }),
    execPath: spec.execPath ?? (win ? 'C:\\Program Files\\Orca\\Orca.exe' : '/opt/Orca/orca'),
    tmpdir: spec.tmpdir ?? (win ? path.join(home, 'AppData', 'Local', 'Temp') : '/tmp'),
    path: { join: path.join, dirname: path.dirname, delimiter: path.delimiter },
    spawn,
    exists: (p) => p in files || bins.has(p) || isDir(p),
    readFile: async (p) => {
      if (!(p in files)) throw enoent(p)
      return files[p]
    },
    readdir: async (p) => {
      if (!isDir(p)) throw enoent(p)
      const prefix = under(p)
      const names = everything()
        .filter((k) => k.startsWith(prefix))
        .map((k) => k.slice(prefix.length).split(sep)[0])
      return [...new Set(names)]
    },
    mkdtemp: async (prefix) => {
      const dir = `${prefix}${String(++temp).padStart(6, '0')}`
      dirs.add(dir)
      return dir
    },
    rm: async (p) => {
      removed.push(p)
      const prefix = under(p)
      for (const k of Object.keys(files)) if (k === p || k.startsWith(prefix)) delete files[k]
      for (const k of [...bins]) if (k === p || k.startsWith(prefix)) bins.delete(k)
      for (const k of [...dirs]) if (k === p || k.startsWith(prefix)) dirs.delete(k)
    },
    timers: fakeTimers(),
    calls,
    unexpected,
    children,
    files,
    bins,
    removed,
    script: (s) => void scripts.unshift(s)
  }
}

// ---------------------------------------------------------------- fake CLI answers

export interface BoxAccount {
  email: string
  /** Default: its place in the list, from 1. */
  number?: number
  active?: boolean
  needsRelogin?: boolean
  plan?: string | null
}

export type BoxAccounts = Partial<Record<Provider, BoxAccount[]>>

/** A workspace the fake Orca CLI (and a seeded topology) knows. */
export interface BoxWorkspace {
  id: string
  path: string
  name?: string | null
  /** Selector of the workspace that dispatched it, e.g. `id:bot`. */
  parent?: string | null
  gitRoot?: string | null
  isArchived?: boolean
}

const numbered = (list: BoxAccount[] = []) => list.map((a, i) => ({ ...a, number: a.number ?? i + 1 }))

/** `ccswap list --json` (docs/json.md shape) for these accounts. */
export function ccswapListJson(accounts: BoxAccounts): string {
  const rows = (p: Provider) =>
    numbered(accounts[p]).map((a) => ({
      number: a.number,
      email: a.email,
      active: a.active === true,
      usageStatus: a.needsRelogin ? 'relogin_required' : 'ok',
      ...(p === 'codex' ? { planType: a.plan ?? null } : { plan: a.plan ? { label: a.plan } : null })
    }))
  return JSON.stringify({ claude: { accounts: rows('claude') }, codex: { accounts: rows('codex') }, agy: { accounts: rows('agy') } })
}

/** ccswap's sequence.json for these Claude accounts. */
export function sequenceJson(claude: BoxAccount[] = []): string {
  const list = numbered(claude)
  return JSON.stringify({
    activeAccountNumber: list.find((a) => a.active)?.number ?? null,
    accounts: Object.fromEntries(list.map((a) => [String(a.number), { email: a.email }]))
  })
}

/** ccswap's mappings.json for these Claude bindings (path -> email). */
export const mappingsJson = (bindings: Record<string, string>): string =>
  JSON.stringify({ mappings: Object.fromEntries(Object.entries(bindings).map(([p, email]) => [p, { email }])) })

/** `orca worktree show --worktree <sel> --json`. */
export const worktreeShowJson = (w: BoxWorkspace): string =>
  JSON.stringify({ result: { worktree: { id: w.id, path: w.path, displayName: w.name ?? '', parent: w.parent ? { selector: w.parent } : null } } })

/** `orca worktree list --json`. */
export const worktreeListJson = (list: BoxWorkspace[]): string =>
  JSON.stringify({ result: { worktrees: list.map((w) => ({ id: w.id, path: w.path, isArchived: w.isArchived === true })) } })

/** `claude auth status --json`. */
export const claudeAuthStatusJson = (login: { loggedIn: boolean; email?: string | null }): string =>
  JSON.stringify({ loggedIn: login.loggedIn, ...(login.email ? { email: login.email } : {}) })

/** Answers `git -C <p> rev-parse --path-format=absolute --git-common-dir` from path -> repo root. */
export function gitScript(roots: Record<string, string>): Script {
  return {
    match: /^git -C .+ rev-parse --path-format=absolute --git-common-dir$/,
    respond: (call) => {
      const root = roots[call.args[1]]
      return root ? { stdout: `${root}/.git\n` } : { code: 128, stderr: 'fatal: not a git repository (or any of the parent directories): .git' }
    }
  }
}

/** Answers `orca worktree show` / `list` (the CLI named `orca-ide` on Linux, `orca` elsewhere). */
export function orcaCliScripts(workspaces: BoxWorkspace[]): Script[] {
  return [
    {
      match: /^(orca-ide|orca) worktree show --worktree \S+ --json$/,
      respond: (call) => {
        const sel = call.args[3]
        const id = sel.startsWith('id:') ? sel.slice(3) : sel
        const w = workspaces.find((x) => x.id === id || x.id === sel)
        return w ? { stdout: worktreeShowJson(w) } : { code: 1, stderr: `worktree not found: ${sel}` }
      }
    },
    { match: /^(orca-ide|orca) worktree list --json$/, respond: () => ({ stdout: worktreeListJson(workspaces) }) }
  ]
}

// ---------------------------------------------------------------- ready-made machines

export interface BoxOptions {
  home?: string
  /** Replaces the default env. */
  env?: Record<string, string>
  files?: Record<string, string>
  bins?: string[]
  /** Checked before the box's own scripts. */
  commands?: Script[]
  /** ccswap installed in ~/.local/bin; default true. */
  ccswap?: boolean
  accounts?: BoxAccounts
  /** Writes sequence.json from the Claude accounts; default true. */
  sequence?: boolean
  /** Claude bindings (path -> email), written to ccswap's mappings.json. */
  claudeBindings?: Record<string, string>
  /** Whether `ccswap codex --help` / `ccswap agy --help` list `run`; default codex yes, agy no. */
  runSupport?: { codex?: boolean; agy?: boolean }
  /** path -> main repo, for git rev-parse; any other path is not in git. */
  gitRoots?: Record<string, string>
  /** The Orca CLI next to the running Orca; default false (no CLI found). */
  orcaCli?: boolean
  /** What the fake Orca CLI knows. */
  workspaces?: BoxWorkspace[]
  /** A router script at ~/.local/bin/claude; default none. */
  routerScript?: 'none' | 'ok' | 'outdated'
  /** Claude Code (native install). Default: installed, logged in as the first Claude account. */
  claude?: false | { loggedIn?: boolean; email?: string | null }
  /** Codex CLI. Default: not installed. */
  codex?: false | { loggedIn?: boolean }
  /** Antigravity CLI. Default: not installed. */
  agy?: boolean
}

function box(platform: 'linux' | 'win32', o: BoxOptions): FakeMachine {
  const win = platform === 'win32'
  const path = win ? win32 : posix
  const home = o.home ?? (win ? 'C:\\Users\\me' : '/home/u')
  const exe = (name: string) => path.join(home, '.local', 'bin', win ? `${name}.exe` : name)
  const env = o.env ?? (win ? { USERPROFILE: home, LOCALAPPDATA: path.join(home, 'AppData', 'Local'), PATH: '' } : { HOME: home, PATH: '/usr/local/bin:/usr/bin:/bin' })
  const xdg = env.XDG_DATA_HOME ?? ''
  const swap = platform === 'linux' ? (xdg.startsWith('/') ? path.join(xdg, 'claude-swap') : path.join(home, '.local', 'share', 'claude-swap')) : path.join(home, '.claude-swap-backup')
  const execPath = win ? 'C:\\Program Files\\Orca\\Orca.exe' : '/opt/Orca/orca'
  const accounts = o.accounts ?? {}
  const files: Record<string, string> = {}
  const bins: string[] = []
  const commands: Script[] = []

  if (o.ccswap !== false) {
    bins.push(exe('ccswap'))
    const run = { codex: o.runSupport?.codex !== false, agy: o.runSupport?.agy === true }
    commands.push(
      { match: 'ccswap list --json', respond: () => ({ stdout: ccswapListJson(accounts) }) },
      { match: 'ccswap codex --help', stdout: `Usage: ccswap codex [add|list|switch|remove${run.codex ? '|run' : ''}]\n` },
      { match: 'ccswap agy --help', stdout: `Usage: ccswap agy [add|list|switch|remove${run.agy ? '|run' : ''}]\n` }
    )
  }
  if (o.sequence !== false) files[path.join(swap, 'sequence.json')] = sequenceJson(accounts.claude)
  if (o.claudeBindings) files[path.join(swap, 'mappings.json')] = mappingsJson(o.claudeBindings)

  if (o.claude !== false) {
    bins.push(path.join(home, '.local', 'share', 'claude', 'versions', '2.1.0'))
    const login = { loggedIn: o.claude?.loggedIn ?? true, email: o.claude?.email !== undefined ? o.claude.email : (accounts.claude?.[0]?.email ?? null) }
    commands.push({ match: '2.1.0 auth status --json', stdout: claudeAuthStatusJson(login) })
  }
  if (o.codex) {
    bins.push(exe('codex'))
    commands.push(o.codex.loggedIn ? { match: 'codex login status', stdout: 'Logged in using ChatGPT\n' } : { match: 'codex login status', code: 1, stderr: 'Not logged in\n' })
  }
  if (o.agy) bins.push(exe('agy'))

  if (o.routerScript === 'ok' || o.routerScript === 'outdated') {
    const script = o.routerScript === 'ok' ? '#!/bin/sh\n# claude-account-router\n# honours CLAUDE_ROUTER_ACCOUNT\n' : '#!/bin/sh\n# claude-account-router (old)\n'
    files[path.join(home, '.local', 'bin', 'claude')] = script
    files[path.join(home, '.local', 'share', 'claude-router', 'claude')] = script
  }

  commands.push(gitScript(o.gitRoots ?? {}))
  if (o.orcaCli) {
    bins.push(win ? path.join(path.dirname(execPath), 'resources', 'bin', 'orca.exe') : path.join(path.dirname(execPath), 'resources', 'bin', 'orca-ide'))
    commands.push(...orcaCliScripts(o.workspaces ?? []))
  }

  return fakeMachine({
    platform,
    home,
    env,
    execPath,
    files: { ...files, ...o.files },
    bins: [...bins, ...(o.bins ?? [])],
    commands: [...(o.commands ?? []), ...commands]
  })
}

/** Most features' Background: Linux, home /home/u, ccswap at /home/u/.local/bin/ccswap (codex run
 *  yes, agy run no), Claude Code installed and logged in, no Orca CLI unless asked. */
export const linuxBox = (overrides: BoxOptions = {}): FakeMachine => box('linux', overrides)

/** The same on Windows: home C:\Users\me, `.exe` names, Windows paths. */
export const winBox = (overrides: BoxOptions = {}): FakeMachine => box('win32', overrides)

/** A topology snapshot (what a restarted worker reads from storage) for these workspaces. */
export function topologyOf(list: BoxWorkspace[]): Snapshot {
  return Object.fromEntries(
    list.map((w): [string, Node] => [w.id, { id: w.id, path: w.path, name: w.name ?? null, parent: w.parent ?? null, gitRoot: w.gitRoot ?? null, at: 0 }])
  )
}

// ---------------------------------------------------------------- the worker on a fake machine

type WorkspaceListRow = { id: string; kind: 'worktree' | 'folder'; name: string; path: string; branch: string | null; hostId: string | null }
type ProjectRow = { id: string; name: string; kind: 'git' | 'folder'; hostId: string | null; path: string; hidden?: boolean }

export interface RouterHost {
  /** `workspace.list` rows (where each workspace lives: local or another host). */
  workspaces?: WorkspaceListRow[]
  /** `workspace.readContext`; default null (nothing focused). */
  readContext?: { workspaceId?: string; branch: string; displayName: string; terminals: { id: string; title?: string }[] } | null
  projects?: ProjectRow[]
  /** Seeds `storage.topology`: workspaces Orca already told the worker about. */
  known?: BoxWorkspace[]
  storage?: Record<string, JsonValue>
  /** More host answers; they win over the ones above. */
  results?: Record<string, unknown>
}

export interface Router {
  worker: TestWorker
  machine: FakeMachine
  host: MockHost
  /** Deactivates the worker, kills every child still running and puts the previous machine back. */
  close(): Promise<void>
}

export function routerHost(o: RouterHost = {}): MockHost {
  const storage: Record<string, JsonValue> = { ...o.storage }
  if (o.known) storage.topology = topologyOf(o.known) as unknown as JsonValue
  return mockHost({
    results: {
      'workspace.list': { workspaces: o.workspaces ?? [], truncated: false },
      'workspace.readContext': o.readContext ?? null,
      'project.list': { projects: o.projects ?? [], truncated: false },
      'statusBar.update': { ok: true },
      ...o.results
    },
    storage
  })
}

const tick = (ms = 10) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Waits until the worker's background work on `m` stops spawning (children that hang aside). */
async function settle(m: FakeMachine, maxMs = 1000): Promise<void> {
  let seen = -1
  for (let waited = 0; waited < maxMs; waited += 10) {
    const quiet = m.calls.length === seen && !m.children.some((c) => c.running && !c.hang)
    if (quiet) return
    seen = m.calls.length
    await tick()
  }
}

/** Mounts the real worker (activate / deactivate from worker.ts) on `m` over a mock host. */
export async function mountRouter(m: FakeMachine, host: RouterHost = {}): Promise<Router> {
  const restore = useMachine(m)
  let worker: TestWorker
  try {
    worker = await mountWorker({ default: activate, deactivate }, { host: routerHost(host) })
  } catch (err) {
    restore()
    throw err
  }
  let closed = false
  return {
    worker,
    machine: m,
    host: worker.host,
    async close() {
      if (closed) return
      closed = true
      try {
        await worker.deactivate()
        await settle(m)
      } finally {
        // R2: nothing keeps running, and the next test starts on the machine it expects.
        for (const c of m.children) c.kill()
        await settle(m, 100)
        restore()
      }
    }
  }
}

/** Fires `agent.launch.before` and fails the test when the hook timed out or threw: orca/testing
 *  counts those as passing and only logs them (plan R1). */
export async function fireHook(
  worker: TestWorker,
  event: PluginHooks['agent.launch.before']['event']
): Promise<{ decision: HookDecision<'agent.launch.before'>; ms: number }> {
  const before = worker.logs.length
  const t0 = Date.now()
  const decision = await worker.hooks.fire('agent.launch.before', event)
  const ms = Date.now() - t0
  const failed = worker.logs.slice(before).filter((l) => /^hook agent\.launch\.before (skipped|denied) after/.test(l))
  assert.deepEqual(failed, [], 'the launch hook timed out or threw')
  return { decision, ms }
}

/** Polls `pred` every 10 ms until it holds; throws after `timeoutMs`. */
export async function waitFor(pred: () => boolean | Promise<boolean>, timeoutMs = 1000): Promise<void> {
  const end = Date.now() + timeoutMs
  for (;;) {
    if (await pred()) return
    if (Date.now() >= end) throw new Error(`waitFor: still false after ${timeoutMs} ms`)
    await tick()
  }
}

export interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(err: unknown): void
}

/** A promise the test settles, e.g. to hold background work open. */
export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// ---------------------------------------------------------------- helpers for the characterization tests

/** Waits until the worker's start-up background work (ccswap list / run support / scans) is done. */
export async function routerReady(r: Router): Promise<void> {
  await settle(r.machine)
  await tick(20)
  await settle(r.machine)
}

/** The launch records the hook wrote (newest first). The hook writes them without being awaited:
 *  with `atLeast` this waits for that many. */
export async function launches(r: Router, atLeast = 0): Promise<LaunchRow[]> {
  const read = () => {
    const v = r.host.data().storage.launches
    return Array.isArray(v) ? (v as unknown as LaunchRow[]) : []
  }
  if (atLeast) await waitFor(() => read().length >= atLeast)
  return read()
}

/** Closes the router, then checks nothing unscripted ran and the host refused nothing. */
export async function finish(r: Router): Promise<void> {
  await r.close()
  assert.deepEqual(r.machine.unexpected, [])
  assert.deepEqual(r.worker.refusals, [])
}
