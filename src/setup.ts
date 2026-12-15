// Getting a machine ready, without the person touching a terminal:
//  - install ccswap (uv tool install; pipx; or install uv first with its official installer),
//  - put the Claude Code login already on the machine into ccswap,
//  - add another account, or renew one, by signing in inside a throwaway profile
//    (Claude: `claude auth login` with CLAUDE_CONFIG_DIR, what `ccswap relogin` does too;
//    Codex: `codex login` with CODEX_HOME): the CLI opens the browser itself, and the default
//    login (~/.claude, ~/.codex) is never touched.
import {
  childEnv,
  spawnCommand,
  claudeLogin,
  findCcswap,
  findClaude,
  findCli,
  machine,
  run,
  setCcswapPath,
  type ChildLike,
  type RunResult
} from './system'
import type { JobView } from './protocol'
import { providerLabel, type Provider } from './providers'

const INSTALL_MS = 10 * 60_000
const LOGIN_MS = 15 * 60_000
const MAX_LOG = 40

/** The sign-in link in `claude auth login` output, which wraps it in OSC 8 hyperlink codes. */
export function findLoginUrl(text: string): string | null {
  const plain = text.replace(/\x1b\]8;[^\x07\x1b]*(\x07|\x1b\\)/g, ' ').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
  const m = /https:\/\/[^\s\x07\x1b'"<>]*oauth[^\s\x07\x1b'"<>]*/.exec(plain)
  return m ? m[0] : null
}

/** The account a Codex sign-in is for, from `auth.json` in its CODEX_HOME: the email claim of
 *  `tokens.id_token` (a JWT; only its payload is read, the signature is not checked). Null when the
 *  file is not that shape: Codex's own format, which may change (Q15, plan R10). */
export function codexEmailFromAuth(text: string): string | null {
  try {
    const token = (JSON.parse(text) as { tokens?: { id_token?: unknown } } | null)?.tokens?.id_token
    const part = typeof token === 'string' ? token.split('.')[1] : undefined
    if (!part) return null
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4)
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))) as Record<string, unknown> | null
    const profile = claims?.['https://api.openai.com/profile'] as { email?: unknown } | undefined
    const email = claims?.email ?? profile?.email
    return typeof email === 'string' && email.trim() ? email.trim() : null
  } catch {
    return null
  }
}

/** Same account (ASM-8): case and surrounding spaces do not count. */
const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Drops terminal escape codes and blank lines from a chunk of output. */
function cleanLines(text: string): string[] {
  return text
    .replace(/\x1b\]8;[^\x07\x1b]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .split(/\r?\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean)
}

interface LiveJob {
  view: JobView
  child: ChildLike | null
  /** Ends the command a step is running (install steps go through run()). */
  kill: (() => void) | null
  cleanup: (() => Promise<void>) | null
}

export class Setup {
  private job: LiveJob | null = null

  constructor(private readonly onChange: () => void) {}

  get view(): JobView | null {
    return this.job ? { ...this.job.view, log: [...this.job.view.log] } : null
  }

  get busy(): boolean {
    return this.job?.view.status === 'running'
  }

  private start(kind: JobView['kind'], title: string): LiveJob {
    if (this.busy) throw Object.assign(new Error('另一個設定步驟還在進行中'), { code: 'conflict' })
    const job: LiveJob = {
      view: { kind, title, status: 'running', message: '進行中…', url: null, waitingForCode: false, log: [], startedAt: Date.now(), endedAt: null },
      child: null,
      kill: null,
      cleanup: null
    }
    this.job = job
    this.onChange()
    return job
  }

  private log(job: LiveJob, text: string): void {
    const lines = cleanLines(text)
    if (!lines.length) return
    job.view.log.push(...lines)
    if (job.view.log.length > MAX_LOG) job.view.log.splice(0, job.view.log.length - MAX_LOG)
    this.onChange()
  }

  private async finish(job: LiveJob, status: JobView['status'], message: string): Promise<void> {
    if (job.view.status !== 'running') return
    job.view.status = status
    job.view.message = message
    job.view.waitingForCode = false
    job.view.endedAt = Date.now()
    job.child = null
    job.kill = null
    const cleanup = job.cleanup
    job.cleanup = null
    await cleanup?.().catch(() => {})
    this.onChange()
  }

  private async step(job: LiveJob, label: string, cmd: string, args: string[], timeoutMs: number, env?: Record<string, string>): Promise<RunResult> {
    // A cancelled job (or a deactivated plugin) runs nothing more.
    if (job.view.status !== 'running') throw new Error(job.view.message)
    job.view.message = label
    this.log(job, `$ ${[cmd.split(/[\\/]/).pop(), ...args].join(' ')}`)
    const r = await run(cmd, args, timeoutMs, { env, onSpawn: (kill) => (job.kill = kill) })
    job.kill = null
    this.log(job, r.stdout.slice(-2000))
    this.log(job, r.stderr.slice(-2000))
    return r
  }

  // ---------------------------------------------------------------- install

  /** Installs ccswap if it is missing, then imports the current Claude Code login. */
  async install(): Promise<void> {
    const job = this.start('install', '安裝並設定 ccswap')
    try {
      if (!findCcswap()) await this.installCcswap(job)
      if (!findCcswap()) {
        await this.finish(job, 'failed', '安裝 ccswap 失敗，請看下方紀錄')
        return
      }
      const note = await this.importCurrent(job)
      await this.finish(job, 'done', note)
    } catch (err) {
      await this.finish(job, 'failed', err instanceof Error ? err.message : String(err))
    }
  }

  private async installCcswap(job: LiveJob): Promise<void> {
    let uv = findCli('uv')
    if (!uv) {
      const pipx = findCli('pipx')
      if (pipx) {
        const r = await this.step(job, '用 pipx 安裝 ccswap…', pipx, ['install', 'ccswap'], INSTALL_MS)
        if (r.code === 0 && findCcswap()) return
      }
      uv = await this.installUv(job)
      if (!uv) throw new Error('找不到 uv，也無法自動安裝（需要 curl 或 wget）')
    }
    const r = await this.step(job, '用 uv 安裝 ccswap（第一次會一併下載 Python）…', uv, ['tool', 'install', 'ccswap'], INSTALL_MS)
    if (r.code !== 0 && !/already installed/i.test(r.stdout + r.stderr)) throw new Error('uv tool install ccswap 失敗')
    if (!findCcswap()) {
      // A custom UV_TOOL_BIN_DIR: ask uv where it put the command.
      const dir = (await run(uv, ['tool', 'dir', '--bin'], 30000)).stdout.trim()
      const bin = dir && machine().path.join(dir, machine().platform === 'win32' ? 'ccswap.exe' : 'ccswap')
      if (bin && machine().exists(bin)) setCcswapPath(bin)
    }
  }

  /** The official uv installer (https://docs.astral.sh/uv/). It puts uv in ~/.local/bin. */
  private async installUv(job: LiveJob): Promise<string | null> {
    if (machine().platform === 'win32') {
      await this.step(job, '安裝 uv…', 'powershell', ['-NoProfile', '-ExecutionPolicy', 'ByPass', '-c', 'irm https://astral.sh/uv/install.ps1 | iex'], INSTALL_MS)
    } else if (findCli('curl')) {
      await this.step(job, '安裝 uv…', 'sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], INSTALL_MS)
    } else if (findCli('wget')) {
      await this.step(job, '安裝 uv…', 'sh', ['-c', 'wget -qO- https://astral.sh/uv/install.sh | sh'], INSTALL_MS)
    } else {
      return null
    }
    return findCli('uv')
  }

  /** `ccswap add` for the login Claude Code already has, unless ccswap holds it. Safe to repeat:
   *  ccswap refreshes an account it already has in place. */
  private async importCurrent(job: LiveJob): Promise<string> {
    const ccswap = findCcswap()
    if (!ccswap) return 'ccswap 未安裝'
    const login = await claudeLogin()
    if (!login.found) return 'ccswap 已安裝；找不到 Claude Code，裝好 Claude Code 後再按「新增帳號」'
    if (!login.loggedIn) return 'ccswap 已安裝；Claude Code 還沒登入，按「新增帳號」登入第一個帳號'
    const r = await this.step(job, `把目前登入的 ${login.email ?? '帳號'} 加入 ccswap…`, ccswap, ['add'], 60000)
    if (r.code !== 0) throw new Error(`ccswap add 失敗：${(r.stderr || r.stdout).trim().slice(-200)}`)
    return `完成：ccswap 已安裝，${login.email ?? '目前的帳號'} 已加入`
  }

  /** Imports the current Claude Code login without the install job's UI (used at start-up). */
  async importCurrentQuietly(known: readonly string[]): Promise<boolean> {
    const ccswap = findCcswap()
    if (!ccswap || this.busy) return false
    const login = await claudeLogin()
    if (!login.loggedIn || !login.email || known.includes(login.email)) return false
    const r = await run(ccswap, ['add'], 60000)
    return r.code === 0
  }

  /** `ccswap codex add` when ccswap has no Codex account yet and Codex is logged in. Needs
   *  Codex's file credential store; a keyring login is left alone. */
  async importCodexQuietly(knownCount: number): Promise<boolean> {
    const ccswap = findCcswap()
    const codex = findCli('codex')
    if (!ccswap || !codex || this.busy || knownCount > 0) return false
    if ((await run(codex, ['login', 'status'], 20000)).code !== 0) return false
    return (await run(ccswap, ['codex', 'add'], 60000)).code === 0
  }

  /** `ccswap agy add`: saves the Antigravity login the machine has now. */
  async importAgy(): Promise<void> {
    const ccswap = findCcswap()
    if (!ccswap) throw Object.assign(new Error('請先安裝 ccswap'), { code: 'unavailable' })
    const job = this.start('add', '匯入目前的 Antigravity 登入')
    const r = await this.step(job, '把目前的 Antigravity 登入加入 ccswap…', ccswap, ['agy', 'add'], 60000)
    await this.finish(job, r.code === 0 ? 'done' : 'failed', r.code === 0 ? '已加入' : `失敗：${(r.stderr || r.stdout).trim().slice(-200)}`)
  }

  // ---------------------------------------------------------------- sign-in

  /** Codex: signs in again and refreshes the saved account in place (ccswap updates an account
   *  it has), but only when the sign-in is for `email` (Q15): another account is not added. */
  async reloginCodex(email: string): Promise<void> {
    return this.addCodex(email)
  }

  /** Signs in another account in a throwaway profile and adds it to ccswap. */
  async addAccount(provider: Provider, email?: string): Promise<void> {
    if (provider === 'claude') return this.addClaude(email)
    if (provider === 'codex') return this.addCodex()
    throw Object.assign(new Error('Antigravity 帳號請先用 agy 登入，再按「匯入目前的登入」'), { code: 'invalid_params' })
  }

  private async addClaude(email?: string): Promise<void> {
    const ccswap = findCcswap()
    const claude = await findClaude()
    if (!ccswap) throw Object.assign(new Error('請先安裝 ccswap'), { code: 'unavailable' })
    if (!claude) throw Object.assign(new Error('找不到 Claude Code（claude）'), { code: 'unavailable' })
    const job = this.start('add', '新增 Claude 帳號')
    const m = machine()
    const profile = await m.mkdtemp(m.path.join(m.tmpdir, 'agent-account-router-'))
    job.cleanup = () => m.rm(profile, { recursive: true, force: true })
    const env = { CLAUDE_CONFIG_DIR: profile }
    const args = ['auth', 'login', ...(email ? ['--email', email] : [])]
    this.signIn(job, claude, args, env, async () => {
      const who = await run(claude, ['auth', 'status', '--json'], 20000, { env })
      let added = '新帳號'
      try {
        added = (JSON.parse(who.stdout) as { email?: string }).email ?? added
      } catch {
        // keep the generic name
      }
      const r = await this.step(job, `把 ${added} 加入 ccswap…`, ccswap, ['add'], 60000, env)
      if (r.code !== 0) throw new Error(`ccswap add 失敗：${(r.stderr || r.stdout).trim().slice(-200)}`)
      return `已加入 ${added}`
    })
  }

  /** `codex login` into a throwaway CODEX_HOME (file credential store, which ccswap needs),
   *  then `ccswap codex add` from it. Re-adding an account ccswap has refreshes it. With
   *  `expected`, the sign-in must be for that account (read from the new auth.json). */
  private async addCodex(expected?: string): Promise<void> {
    const ccswap = findCcswap()
    const codex = findCli('codex')
    if (!ccswap) throw Object.assign(new Error('請先安裝 ccswap'), { code: 'unavailable' })
    if (!codex) throw Object.assign(new Error('找不到 Codex CLI（codex）'), { code: 'unavailable' })
    const job = this.start('add', '新增 Codex 帳號')
    const m = machine()
    const home = await m.mkdtemp(m.path.join(m.tmpdir, 'codex-account-router-'))
    job.cleanup = () => m.rm(home, { recursive: true, force: true })
    const env = { CODEX_HOME: home }
    this.signIn(job, codex, ['login', '-c', 'cli_auth_credentials_store="file"'], env, async () => {
      if (expected !== undefined) {
        const auth = await m.readFile(m.path.join(home, 'auth.json')).catch(() => null)
        const signedIn = auth === null ? null : codexEmailFromAuth(auth)
        // An account that cannot be told counts as another one: nothing is added.
        if (!signedIn || !sameEmail(signedIn, expected)) throw new Error(`登入的是${signedIn ? ` ${signedIn}` : '（無法確認的帳號）'}，不是 ${expected}；未加入 ccswap`)
      }
      const r = await this.step(job, '把新的 Codex 登入加入 ccswap…', ccswap, ['codex', 'add'], 60000, env)
      if (r.code !== 0) throw new Error(`ccswap codex add 失敗：${(r.stderr || r.stdout).trim().slice(-200)}`)
      return `已加入 ${providerLabel('codex')} 帳號`
    })
  }

  /** `ccswap relogin <num>`: renews a saved login without switching to it. */
  async relogin(account: number): Promise<void> {
    const ccswap = findCcswap()
    if (!ccswap) throw Object.assign(new Error('請先安裝 ccswap'), { code: 'unavailable' })
    const job = this.start('relogin', `重新登入帳號 ${account}`)
    this.signIn(job, ccswap, ['relogin', String(account)], {}, async () => `帳號 ${account} 已重新登入`)
  }

  private signIn(job: LiveJob, cmd: string, args: string[], env: Record<string, string>, after: () => Promise<string>): void {
    job.view.message = '瀏覽器應該已開啟登入頁；登入後這裡會自動完成'
    this.log(job, `$ ${[cmd.split(/[\\/]/).pop(), ...args].join(' ')}`)
    let child: ChildLike
    try {
      child = spawnCommand(cmd, args, { env: childEnv(env), stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      void this.finish(job, 'failed', String(err))
      return
    }
    job.child = child
    // machine().timers, so a test can run the 15 minutes out at once.
    const timers = machine().timers
    const timer = timers.setTimeout(() => {
      child.kill()
      void this.finish(job, 'failed', '登入逾時（15 分鐘）')
    }, LOGIN_MS)
    const onData = (d: { toString(): string }) => {
      const text = d.toString()
      const url = findLoginUrl(text)
      if (url && !job.view.url) job.view.url = url
      if (/paste code/i.test(text)) job.view.waitingForCode = true
      this.log(job, text)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', (err) => {
      timers.clear(timer)
      void this.finish(job, 'failed', String(err))
    })
    child.on('close', (code) => {
      timers.clear(timer)
      if (job.view.status !== 'running') return
      if (code !== 0) {
        void this.finish(job, 'failed', `登入沒有完成（結束代碼 ${code}）`)
        return
      }
      job.child = null
      job.view.waitingForCode = false
      after().then(
        (message) => this.finish(job, 'done', message),
        (err) => this.finish(job, 'failed', err instanceof Error ? err.message : String(err))
      )
    })
  }

  /** The code the sign-in page shows, for when the browser cannot reach back to the CLI. */
  sendCode(code: string): void {
    const job = this.job
    if (!job?.child?.stdin || job.view.status !== 'running') {
      throw Object.assign(new Error('沒有等待中的登入'), { code: 'conflict' })
    }
    job.child.stdin.write(code.trim() + '\n')
    job.view.waitingForCode = false
    this.log(job, '（已送出代碼）')
  }

  /** Ends the running job: its process is killed at once (before the first await, so a plugin
   *  being deactivated stops it even if Orca does not wait), then its temporary folder is removed. */
  cancel(): Promise<void> {
    const job = this.job
    if (!job || job.view.status !== 'running') return Promise.resolve()
    job.child?.kill()
    job.kill?.()
    return this.finish(job, 'cancelled', '已取消')
  }

  dismiss(): void {
    if (!this.busy) {
      this.job = null
      this.onChange()
    }
  }
}
