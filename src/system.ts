// Everything the worker reads from or runs on this machine: ccswap, Claude Code, the Orca CLI,
// git, the bot folders, the DeepSeek rule files and an optional router script. Commands run
// without a shell.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { normPath, parseMappings, parseRuleLines, type DeepseekRules, type Mapping } from './resolve'
import type { Provider } from './providers'

export const HOME = homedir()
export const BOTS_DIR = join(HOME, '.orca', 'bots')
/** ccswap's data folder (mappings.json, sequence.json), as ccswap's paths.get_backup_root()
 *  picks it: `$XDG_DATA_HOME/claude-swap` or `~/.local/share/claude-swap` on Linux (and WSL),
 *  `~/.claude-swap-backup` on macOS and Windows. */
export function ccswapDataDir(platform: string = process.platform, env: Record<string, string | undefined> = process.env, home: string = HOME): string {
  if (platform === 'linux') {
    let xdg = env.XDG_DATA_HOME ?? ''
    if (xdg.startsWith('~')) xdg = home + xdg.slice(1)
    if (xdg.startsWith('/')) return join(xdg, 'claude-swap')
    return join(home, '.local', 'share', 'claude-swap')
  }
  return join(home, '.claude-swap-backup')
}
const SWAP_DIR = ccswapDataDir()
const RULES_DIR = join(HOME, '.config', 'claude-router')
export const ROUTER_LIVE = join(HOME, '.local', 'bin', 'claude')
export const ROUTER_MASTER = join(HOME, '.local', 'share', 'claude-router', 'claude')

const IS_WIN = process.platform === 'win32'

function searchPath(): string[] {
  const extra = [
    join(HOME, '.local', 'bin'), // uv / pipx tools, Claude Code's native installer
    join(HOME, '.cargo', 'bin'), // older uv installs
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ]
  return [...new Set([...(process.env.PATH ?? '').split(delimiter).filter(Boolean), ...extra])]
}

/** The environment children run with: a wider PATH, and CLAUDE_ROUTER_INNER so a router script
 *  installed as `claude` (an older setup) does not pick an account of its own. */
export const childEnv = (extra: Record<string, string> = {}) => ({
  ...process.env,
  PATH: searchPath().join(delimiter),
  CLAUDE_ROUTER_INNER: '1',
  ...extra
})

export function findCli(name: string): string | null {
  const names = IS_WIN ? [`${name}.exe`, `${name}.cmd`, name] : [name]
  for (const dir of searchPath()) {
    for (const n of names) {
      const full = join(dir, n)
      if (existsSync(full)) return full
    }
  }
  return null
}

let ccswapOverride: string | null = null

/** Where ccswap went when uv put it outside the usual folders. */
export function setCcswapPath(path: string): void {
  ccswapOverride = path
}

export const findCcswap = (): string | null => (ccswapOverride && existsSync(ccswapOverride) ? ccswapOverride : findCli('ccswap'))

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

export interface RunOptions {
  cwd?: string
  env?: Record<string, string>
}

/** A Windows command-line word for cmd.exe. */
function winArg(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(word) ? word : `"${word.replace(/"/g, '""')}"`
}

/** `spawn`, except that a Windows `.cmd` / `.bat` (npm shims, `orca.cmd`) runs through cmd.exe:
 *  Node refuses to start those directly. */
export function spawnCommand(cmd: string, args: string[], options: Parameters<typeof spawn>[2]): ReturnType<typeof spawn> {
  if (IS_WIN && /\.(cmd|bat)$/i.test(cmd)) {
    const line = [cmd, ...args].map(winArg).join(' ')
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...options, windowsVerbatimArguments: true })
  }
  return spawn(cmd, args, options)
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
    let child: ReturnType<typeof spawn>
    try {
      child = spawnCommand(cmd, args, { cwd: options.cwd, env: childEnv(options.env), stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: String(err) })
      return
    }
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
  })
}

// ---------------------------------------------------------------- Claude Code

/** Claude Code itself. The native installer keeps real binaries under
 *  ~/.local/share/claude/versions; `claude` on the PATH may be a router script. */
export async function findClaude(): Promise<string | null> {
  const versions = join(HOME, '.local', 'share', 'claude', 'versions')
  try {
    const list = (await readdir(versions)).filter((v) => /^\d+\.\d+\.\d+$/.test(v))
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
    return await readFile(path, 'utf8')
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
  const text = await readText(join(SWAP_DIR, 'mappings.json'))
  if (!text) return []
  try {
    return parseMappings(JSON.parse(text))
  } catch {
    return []
  }
}

/** Account numbers and emails from ccswap's sequence.json: no network, so it is quick. */
export async function readAccounts(): Promise<Account[]> {
  const text = await readText(join(SWAP_DIR, 'sequence.json'))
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
  let slugs: string[]
  try {
    slugs = await readdir(BOTS_DIR)
  } catch {
    return []
  }
  const bots: Bot[] = []
  for (const slug of slugs.sort()) {
    const text = await readText(join(BOTS_DIR, slug, 'bot.json'))
    if (!text) continue
    try {
      const name = (JSON.parse(text) as { name?: unknown }).name
      bots.push({ slug, name: typeof name === 'string' && name ? name : slug, path: join(BOTS_DIR, slug) })
    } catch {
      bots.push({ slug, name: slug, path: join(BOTS_DIR, slug) })
    }
  }
  return bots
}

/** The bot a path lives in, the way the router finds it: ~/.orca/bots/<slug>/... */
export function botSlugOf(path: string): string | null {
  const p = normPath(path)
  const prefix = normPath(BOTS_DIR) + '/'
  if (!p.startsWith(prefix)) return null
  return path.replace(/\\/g, '/').slice(prefix.length).split('/')[0] || null
}

export async function readDeepseek(): Promise<DeepseekRules> {
  return {
    paths: parseRuleLines((await readText(join(RULES_DIR, 'deepseek-paths'))) ?? '', HOME),
    bots: parseRuleLines((await readText(join(RULES_DIR, 'deepseek-bots'))) ?? '', HOME)
  }
}

/** The main repo of a git worktree (or the repo itself); null when the folder is not in git. */
export async function gitRootOf(path: string): Promise<string | null> {
  const r = await run('git', ['-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir'], 3000)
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
  const live = await readText(ROUTER_LIVE)
  if (!live || !live.includes(ROUTER_MARK)) {
    return { state: 'none', detail: '沒有路由器腳本（不需要：plugin 直接用 ccswap run 啟動）' }
  }
  if (!live.includes(ENV_MARK)) {
    return { state: 'outdated', detail: `舊版路由器腳本不認得 ${ENV_MARK}；在 Orca 終端機裡手動執行的 claude 可能用到別的帳號` }
  }
  const master = await readText(ROUTER_MASTER)
  if (master !== null && master !== live) {
    return { state: 'outdated', detail: `${ROUTER_LIVE} 與正本 ${ROUTER_MASTER} 不同（等 systemd 同步）` }
  }
  return { state: 'ok', detail: '路由器腳本已安裝，也支援 plugin 指定帳號' }
}

// ---------------------------------------------------------------- the Orca CLI

/** Where Orca keeps its CLI, newest first: next to the running Orca (this worker is started by
 *  Orca's own executable), where Orca registers it, then PATH. The PATH's plain `orca` on Linux
 *  can be the GNOME screen reader, so only Orca's `orca-ide` counts there. */
export function orcaCliCandidates(platform: string = process.platform, execPath: string = process.execPath, env: Record<string, string | undefined> = process.env): string[] {
  const home = env.HOME || env.USERPROFILE || HOME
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
  for (const c of orcaCliCandidates()) if (existsSync(c)) return c
  const onPath = findCli(IS_WIN ? 'orca' : process.platform === 'linux' ? 'orca-ide' : 'orca')
  if (onPath) return onPath
  if (process.platform === 'linux') {
    // An AppImage mounted by another Orca run.
    try {
      for (const d of await readdir('/tmp')) {
        if (!d.startsWith('.mount_Orca')) continue
        const bin = join('/tmp', d, 'resources', 'bin', 'orca-ide')
        if (existsSync(bin)) return bin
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
