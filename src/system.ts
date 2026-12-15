// Everything the worker reads from or runs on this machine: ccswap, Claude Code, the Orca CLI,
// git, the bot folders, the DeepSeek rule files and an optional router script. Commands run
// without a shell.
//
// All of it goes through `machine()`: the real one is the Node APIs below; tests swap in a fake
// one (src/testkit.ts) with `useMachine`, so nothing here runs a real program under test.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { normPath, parseMappings, parseRuleLines, type DeepseekRules, type Mapping } from './resolve'
import type { Provider } from './providers'

// ---------------------------------------------------------------- the machine

export interface SpawnOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  stdio?: string[]
  windowsVerbatimArguments?: boolean
}

export interface ReadableLike {
  on(event: 'data', listener: (chunk: { toString(): string }) => void): void
}

/** The part of a spawned child system.ts and setup.ts use (as Node's ChildProcess has it). */
export interface ChildLike {
  stdout: ReadableLike
  stderr: ReadableLike
  stdin: { write(data: string): boolean; end(): void } | null
  kill(): boolean
  on(event: 'error', listener: (err: Error) => void): void
  on(event: 'close', listener: (code: number | null) => void): void
}

export interface MachineTimers {
  setTimeout(fn: () => void, ms: number): unknown
  setInterval(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

/** Everything of this machine the plugin touches. */
export interface Machine {
  /** true for testkit's fakeMachine(); false for realMachine(). */
  readonly fake: boolean
  readonly platform: string
  readonly home: string
  readonly env: Record<string, string | undefined>
  readonly execPath: string
  readonly tmpdir: string
  readonly path: { join(...parts: string[]): string; dirname(path: string): string; delimiter: string }
  spawn(cmd: string, args: string[], options: SpawnOptions): ChildLike
  exists(path: string): boolean
  /** Rejects when the file is missing, as fs does. */
  readFile(path: string): Promise<string>
  readdir(path: string): Promise<string[]>
  mkdtemp(prefix: string): Promise<string>
  rm(path: string, options: { recursive?: boolean; force?: boolean }): Promise<void>
  /** For the worker's long-lived timers only; run() keeps the global setTimeout. */
  readonly timers: MachineTimers
}

const REAL: Machine = {
  fake: false,
  platform: process.platform,
  home: homedir(), // once, at load, as `HOME` always was
  env: process.env,
  execPath: process.execPath,
  get tmpdir() {
    return tmpdir()
  },
  path: { join, dirname, delimiter },
  spawn: (cmd, args, options) => spawn(cmd, args, options),
  exists: (path) => existsSync(path),
  readFile: (path) => readFile(path, 'utf8'),
  readdir: (path) => readdir(path),
  mkdtemp: (prefix) => mkdtemp(prefix),
  rm: (path, options) => rm(path, options),
  timers: {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clear: (handle) => {
      clearInterval(handle as number)
      clearTimeout(handle as number)
    }
  }
}

let current: Machine = REAL

/** This machine, as Node sees it. */
export const realMachine = (): Machine => REAL

/** The machine in use: the real one, unless a test swapped it with useMachine. */
export const machine = (): Machine => current

const swapDir = () => ccswapDataDir()
const rulesDir = () => machine().path.join(machine().home, '.config', 'claude-router')
const botsDir = () => machine().path.join(machine().home, '.orca', 'bots')
const routerLive = () => machine().path.join(machine().home, '.local', 'bin', 'claude')
const routerMaster = () => machine().path.join(machine().home, '.local', 'share', 'claude-router', 'claude')
const isWin = () => machine().platform === 'win32'

export const HOME = REAL.home
export const BOTS_DIR = join(HOME, '.orca', 'bots')
/** ccswap's data folder (mappings.json, sequence.json), as ccswap's paths.get_backup_root()
 *  picks it: `$XDG_DATA_HOME/claude-swap` or `~/.local/share/claude-swap` on Linux (and WSL),
 *  `~/.claude-swap-backup` on macOS and Windows. */
export function ccswapDataDir(platform: string = machine().platform, env: Record<string, string | undefined> = machine().env, home: string = machine().home): string {
  const { join } = machine().path
  if (platform === 'linux') {
    let xdg = env.XDG_DATA_HOME ?? ''
    if (xdg.startsWith('~')) xdg = home + xdg.slice(1)
    if (xdg.startsWith('/')) return join(xdg, 'claude-swap')
    return join(home, '.local', 'share', 'claude-swap')
  }
  return join(home, '.claude-swap-backup')
}
export const ROUTER_LIVE = join(HOME, '.local', 'bin', 'claude')
export const ROUTER_MASTER = join(HOME, '.local', 'share', 'claude-router', 'claude')

function searchPath(): string[] {
  const { home, env } = machine()
  const { join, delimiter } = machine().path
  const extra = [
    join(home, '.local', 'bin'), // uv / pipx tools, Claude Code's native installer
    join(home, '.cargo', 'bin'), // older uv installs
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ]
  return [...new Set([...(env.PATH ?? '').split(delimiter).filter(Boolean), ...extra])]
}

/** The environment children run with: a wider PATH, and CLAUDE_ROUTER_INNER so a router script
 *  installed as `claude` (an older setup) does not pick an account of its own. */
export const childEnv = (extra: Record<string, string> = {}) => ({
  ...machine().env,
  PATH: searchPath().join(machine().path.delimiter),
  CLAUDE_ROUTER_INNER: '1',
  ...extra
})

export function findCli(name: string): string | null {
  const m = machine()
  const names = isWin() ? [`${name}.exe`, `${name}.cmd`, name] : [name]
  for (const dir of searchPath()) {
    for (const n of names) {
      const full = m.path.join(dir, n)
      if (m.exists(full)) return full
    }
  }
  return null
}

let ccswapOverride: string | null = null

/** Where ccswap went when uv put it outside the usual folders. */
export function setCcswapPath(path: string): void {
  ccswapOverride = path
}

/** Uses `m` until the returned restore runs; restore puts back the previous machine and ccswap
 *  path. The ccswap path set with setCcswapPath starts empty on `m`. */
export function useMachine(m: Machine): () => void {
  const prev = current
  const prevOverride = ccswapOverride
  current = m
  ccswapOverride = null
  return () => {
    current = prev
    ccswapOverride = prevOverride
  }
}

export const findCcswap = (): string | null => (ccswapOverride && machine().exists(ccswapOverride) ? ccswapOverride : findCli('ccswap'))

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

export interface RunOptions {
  cwd?: string
  env?: Record<string, string>
  /** Gets a way to end the command early (Q16: a setup job cancelled while it runs). */
  onSpawn?: (kill: () => void) => void
}

/** A Windows command-line word for cmd.exe. */
function winArg(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(word) ? word : `"${word.replace(/"/g, '""')}"`
}

/** `spawn`, except that a Windows `.cmd` / `.bat` (npm shims, `orca.cmd`) runs through cmd.exe:
 *  Node refuses to start those directly. */
export function spawnCommand(cmd: string, args: string[], options: SpawnOptions): ChildLike {
  const m = machine()
  if (isWin() && /\.(cmd|bat)$/i.test(cmd)) {
    const line = [cmd, ...args].map(winArg).join(' ')
    return m.spawn(m.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...options, windowsVerbatimArguments: true })
  }
  return m.spawn(cmd, args, options)
}

/** Runs a command to the end, or kills it after `timeoutMs`; never rejects. */
export function run(cmd: string, args: string[], timeoutMs: number, options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (code: number | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    }
    let child: ChildLike
    try {
      child = spawnCommand(cmd, args, { cwd: options.cwd, env: childEnv(options.env), stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: String(err) })
      return
    }
    // The global timer on purpose (not machine().timers): a timeout is real time, in tests too.
    const timer = setTimeout(() => {
      child.kill()
      stderr += `\n(timed out after ${timeoutMs} ms)`
      finish(null)
    }, timeoutMs)
    child.stdout.on('data', (d) => (stdout += d.toString()))
    child.stderr.on('data', (d) => (stderr += d.toString()))
    child.on('error', (err) => {
      stderr += String(err)
      finish(null)
    })
    child.on('close', (code) => finish(code))
    options.onSpawn?.(() => void child.kill())
  })
}

// ---------------------------------------------------------------- Claude Code

/** Claude Code itself. The native installer keeps real binaries under
 *  ~/.local/share/claude/versions; `claude` on the PATH may be a router script. */
export async function findClaude(): Promise<string | null> {
  const { join } = machine().path
  const versions = join(machine().home, '.local', 'share', 'claude', 'versions')
  try {
    const list = (await machine().readdir(versions)).filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    list.sort((a, b) => {
      const pa = a.split('.').map(Number)
      const pb = b.split('.').map(Number)
      return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2]
    })
    if (list.length) return join(versions, list[list.length - 1])
  } catch {
    // not the native installer
  }
  return findCli('claude')
}

export interface ClaudeLogin {
  found: boolean
  loggedIn: boolean
  email: string | null
}

/** `claude auth status --json` for the default login (~/.claude, or CLAUDE_CONFIG_DIR). */
export async function claudeLogin(): Promise<ClaudeLogin> {
  const claude = await findClaude()
  if (!claude) return { found: false, loggedIn: false, email: null }
  const r = await run(claude, ['auth', 'status', '--json'], 20000)
  try {
    const s = JSON.parse(r.stdout) as { loggedIn?: unknown; email?: unknown }
    return { found: true, loggedIn: s.loggedIn === true, email: typeof s.email === 'string' ? s.email : null }
  } catch {
    return { found: true, loggedIn: false, email: null }
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await machine().readFile(path)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- ccswap

export interface Account {
  number: number
  email: string
  active: boolean
  needsRelogin: boolean
  plan: string | null
}

export async function readMappings(): Promise<Mapping[]> {
  const text = await readText(machine().path.join(swapDir(), 'mappings.json'))
  if (!text) return []
  try {
    return parseMappings(JSON.parse(text))
  } catch {
    return []
  }
}

/** Account numbers and emails from ccswap's sequence.json: no network, so it is quick. */
export async function readAccounts(): Promise<Account[]> {
  const text = await readText(machine().path.join(swapDir(), 'sequence.json'))
  if (!text) return []
  try {
    const seq = JSON.parse(text) as { activeAccountNumber?: number; accounts?: Record<string, { email?: string }> }
    return Object.entries(seq.accounts ?? {})
      .filter(([, a]) => typeof a?.email === 'string')
      .map(([n, a]) => ({
        number: Number(n),
        email: a.email as string,
        active: Number(n) === seq.activeAccountNumber,
        needsRelogin: false,
        plan: null
      }))
      .sort((a, b) => a.number - b.number)
  } catch {
    return []
  }
}

export type ProviderAccounts = Record<Provider, Account[]>

/** `ccswap list --json` (docs/json.md): `claude` / `codex` / `agy` each with `accounts[]`. */
export function parseCcswapJson(text: string): ProviderAccounts | null {
  try {
    type Row = { number?: unknown; email?: unknown; active?: unknown; usageStatus?: unknown; plan?: { label?: unknown } | null; planType?: unknown; label?: unknown }
    const data = JSON.parse(text) as Partial<Record<Provider, { accounts?: Row[] }>>
    const out: ProviderAccounts = { claude: [], codex: [], agy: [] }
    for (const p of ['claude', 'codex', 'agy'] as const) {
      for (const a of data[p]?.accounts ?? []) {
        if (typeof a.email !== 'string' || typeof a.number !== 'number') continue
        const plan = typeof a.plan?.label === 'string' ? a.plan.label : typeof a.planType === 'string' ? a.planType : null
        out[p].push({
          number: a.number,
          email: a.email,
          active: a.active === true,
          needsRelogin: a.usageStatus === 'relogin_required',
          plan
        })
      }
      out[p].sort((x, y) => x.number - y.number)
    }
    return out
  } catch {
    return null
  }
}

/** Every provider's accounts. Slow-ish (ccswap may refresh usage), so the worker caches it. */
export async function ccswapAccounts(): Promise<ProviderAccounts | null> {
  const cli = findCcswap()
  if (!cli) return null
  const r = await run(cli, ['list', '--json'], 60000)
  return r.code === 0 || r.stdout.trim().startsWith('{') ? parseCcswapJson(r.stdout) : null
}

/** Which providers this ccswap can run as an account in one process (`<sub> run`). */
export async function ccswapRunSupport(): Promise<Record<Provider, boolean>> {
  const cli = findCcswap()
  const none = { claude: false, codex: false, agy: false }
  if (!cli) return none
  const has = async (sub: string) => /\brun\b/.test((await run(cli, [sub, '--help'], 15000)).stdout)
  return { claude: true, codex: await has('codex'), agy: await has('agy') }
}

function ccswapError(what: string, r: RunResult): Error {
  return Object.assign(new Error(`ccswap ${what} 失敗：${(r.stderr || r.stdout).trim().slice(-300)}`), {
    code: 'action_failed'
  })
}

/** Claude bindings live in ccswap's own directory mappings (`ccswap map`). */
export async function bind(path: string, email: string): Promise<void> {
  const cli = findCcswap()
  if (!cli) throw Object.assign(new Error('找不到 ccswap'), { code: 'unavailable' })
  const r = await run(cli, ['map', email, path], 15000)
  if (r.code !== 0) throw ccswapError('map', r)
}

export async function unbind(path: string): Promise<void> {
  const cli = findCcswap()
  if (!cli) throw Object.assign(new Error('找不到 ccswap'), { code: 'unavailable' })
  const r = await run(cli, ['unmap', path], 15000)
  if (r.code !== 0) throw ccswapError('unmap', r)
}

// ---------------------------------------------------------------- bots, rules, git

export interface Bot {
  slug: string
  name: string
  path: string
}

export async function readBots(): Promise<Bot[]> {
  const dir = botsDir()
  const { join } = machine().path
  let slugs: string[]
  try {
    slugs = await machine().readdir(dir)
  } catch {
    return []
  }
  const bots: Bot[] = []
  for (const slug of slugs.sort()) {
    const text = await readText(join(dir, slug, 'bot.json'))
    if (!text) continue
    try {
      const name = (JSON.parse(text) as { name?: unknown }).name
      bots.push({ slug, name: typeof name === 'string' && name ? name : slug, path: join(dir, slug) })
    } catch {
      bots.push({ slug, name: slug, path: join(dir, slug) })
    }
  }
  return bots
}

/** The bot a path lives in, the way the router finds it: ~/.orca/bots/<slug>/... */
export function botSlugOf(path: string): string | null {
  const p = normPath(path)
  const prefix = normPath(botsDir()) + '/'
  if (!p.startsWith(prefix)) return null
  return path.replace(/\\/g, '/').slice(prefix.length).split('/')[0] || null
}

export async function readDeepseek(): Promise<DeepseekRules> {
  return {
    paths: parseRuleLines((await readText(machine().path.join(rulesDir(), 'deepseek-paths'))) ?? '', machine().home),
    bots: parseRuleLines((await readText(machine().path.join(rulesDir(), 'deepseek-bots'))) ?? '', machine().home)
  }
}

/** The main repo of a git worktree (or the repo itself); null when the folder is not in git. */
export async function gitRootOf(path: string, timeoutMs = 3000): Promise<string | null> {
  const r = await run('git', ['-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir'], timeoutMs)
  const dir = r.code === 0 ? r.stdout.trim() : ''
  return dir.endsWith('/.git') ? dir.slice(0, -5) : null
}

// ---------------------------------------------------------------- the router script

export type RouterState = 'ok' | 'outdated' | 'none'

export interface RouterHealth {
  state: RouterState
  detail: string
}

// The router script's own name (not this plugin's id).
const ROUTER_MARK = 'claude-account-router'
const ENV_MARK = 'CLAUDE_ROUTER_ACCOUNT'

export async function routerHealth(): Promise<RouterHealth> {
  const live = await readText(routerLive())
  if (!live || !live.includes(ROUTER_MARK)) {
    return { state: 'none', detail: '沒有路由器腳本（不需要：plugin 直接用 ccswap run 啟動）' }
  }
  if (!live.includes(ENV_MARK)) {
    return { state: 'outdated', detail: `舊版路由器腳本不認得 ${ENV_MARK}；在 Orca 終端機裡手動執行的 claude 可能用到別的帳號` }
  }
  const master = await readText(routerMaster())
  if (master !== null && master !== live) {
    return { state: 'outdated', detail: `${routerLive()} 與正本 ${routerMaster()} 不同（等 systemd 同步）` }
  }
  return { state: 'ok', detail: '路由器腳本已安裝，也支援 plugin 指定帳號' }
}

// ---------------------------------------------------------------- the Orca CLI

/** Where Orca keeps its CLI, newest first: next to the running Orca (this worker is started by
 *  Orca's own executable), where Orca registers it, then PATH. The PATH's plain `orca` on Linux
 *  can be the GNOME screen reader, so only Orca's `orca-ide` counts there. */
export function orcaCliCandidates(platform: string = machine().platform, execPath: string = machine().execPath, env: Record<string, string | undefined> = machine().env): string[] {
  const { join, dirname } = machine().path
  const home = env.HOME || env.USERPROFILE || machine().home
  const appDir = dirname(execPath)
  const out: string[] = []
  if (env.ORCA_CLI_COMMAND) out.push(env.ORCA_CLI_COMMAND)
  if (env.ORCA_CLI_BIN_DIR) out.push(join(env.ORCA_CLI_BIN_DIR, platform === 'win32' ? 'orca.cmd' : platform === 'linux' ? 'orca-ide' : 'orca'))
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    for (const root of [appDir, join(local, 'Programs', 'Orca'), join(local, 'Programs', 'orca')]) {
      out.push(join(root, 'resources', 'bin', 'orca.cmd'), join(root, 'resources', 'bin', 'orca.exe'), join(root, 'bin', 'orca.cmd'))
    }
  } else if (platform === 'darwin') {
    out.push(join(appDir, '..', 'Resources', 'bin', 'orca'), '/Applications/Orca.app/Contents/Resources/bin/orca')
    out.push(join(home, 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'), '/usr/local/bin/orca', join(home, '.local', 'bin', 'orca'))
  } else {
    out.push(join(appDir, 'resources', 'bin', 'orca-ide'))
    out.push(join(home, '.config', 'orca', 'linux-orca-cli-shim', 'orca'), join(home, '.local', 'bin', 'orca-ide'))
  }
  return [...new Set(out)]
}

export async function findOrcaCli(): Promise<string | null> {
  const m = machine()
  for (const c of orcaCliCandidates()) if (m.exists(c)) return c
  const onPath = findCli(isWin() ? 'orca' : m.platform === 'linux' ? 'orca-ide' : 'orca')
  if (onPath) return onPath
  if (m.platform === 'linux') {
    // An AppImage mounted by another Orca run.
    try {
      for (const d of await m.readdir('/tmp')) {
        if (!d.startsWith('.mount_Orca')) continue
        const bin = m.path.join('/tmp', d, 'resources', 'bin', 'orca-ide')
        if (m.exists(bin)) return bin
      }
    } catch {
      // no /tmp to look in
    }
  }
  return null
}

export interface WorktreeInfo {
  id: string
  path: string
  name: string | null
  /** Selector of the workspace that dispatched this one, e.g. `folder:<uuid>`. */
  parent: string | null
}

/** `orca worktree show --worktree <selector> --json`; null when the CLI or the workspace is missing. */
export async function showWorktree(cli: string, selector: string, timeoutMs: number): Promise<WorktreeInfo | null> {
  const r = await run(cli, ['worktree', 'show', '--worktree', selector, '--json'], timeoutMs)
  if (r.code !== 0) return null
  try {
    const w = (JSON.parse(r.stdout) as { result?: { worktree?: Record<string, unknown> } }).result?.worktree
    if (!w || typeof w.path !== 'string') return null
    const parent = w.parent as { selector?: unknown } | null | undefined
    const sel =
      (parent && typeof parent.selector === 'string' && parent.selector) ||
      (typeof w.parentWorkspaceKey === 'string' && w.parentWorkspaceKey) ||
      null
    return {
      id: typeof w.id === 'string' ? w.id : selector,
      path: w.path,
      name: typeof w.displayName === 'string' && w.displayName ? w.displayName : null,
      parent: sel
    }
  } catch {
    return null
  }
}

/** Ids of every Orca-managed worktree, in the form hooks and events use (`<repo>::<path>`). */
export async function listWorktreeIds(cli: string): Promise<string[]> {
  const r = await run(cli, ['worktree', 'list', '--json'], 15000)
  if (r.code !== 0) return []
  try {
    const list = (JSON.parse(r.stdout) as { result?: { worktrees?: { id?: unknown; isArchived?: unknown }[] } }).result?.worktrees ?? []
    return list.filter((w) => typeof w.id === 'string' && !w.isArchived).map((w) => w.id as string)
  } catch {
    return []
  }
}
