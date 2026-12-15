// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Source } from './resolve'
import type { Provider } from './providers'

export type { Source, Provider }

export interface AccountRow {
  number: number
  email: string
  active: boolean
  needsRelogin: boolean
  plan: string | null
}

/** Which account one provider uses in the focused workspace. */
export interface CurrentRow {
  source: Source
  email: string | null
  matchedPath: string | null
  detail: string
  /** The account is not in ccswap or needs signing in again (the launch still uses it), else null. */
  warning: string | null
}

export interface WorkspaceRow {
  workspaceId: string
  name: string | null
  path: string
  gitRoot: string | null
}

/** The focused workspace when it lives on another machine (SSH host or paired Orca server). */
export interface RemoteRow {
  workspaceId: string
  name: string | null
  path: string
  /** As Orca names it: `ssh:…`, `runtime:…`. */
  hostId: string
  hostLabel: string
  kind: 'ssh' | 'runtime' | 'other'
}

export interface BindingRow {
  path: string
  email: string
}

export interface ProviderState {
  id: Provider
  label: string
  /** ccswap can start this CLI as an account for one process, so bindings take effect. */
  supported: boolean
  /** Why it is not supported, or another note for the panel. */
  note: string | null
  /** The CLI is on this machine. */
  installed: boolean
  accounts: AccountRow[]
  bindings: BindingRow[]
  current: CurrentRow | null
}

export interface BotRow {
  slug: string
  name: string
  path: string
  /** DeepSeek rule for this bot (Claude only). */
  deepseek: boolean
}

export interface ProjectRow {
  id: string
  name: string
  path: string
}

export interface LaunchRow {
  at: number
  provider?: Provider
  workspaceId: string | null
  name: string | null
  email: string | null
  source: Source | 'unknown'
  detail: string
}

/** A setup step the worker runs in the background. */
export interface JobView {
  kind: 'install' | 'add' | 'relogin'
  title: string
  status: 'running' | 'done' | 'failed' | 'cancelled'
  message: string
  /** The sign-in page, when the job is a sign-in and the CLI printed it. */
  url: string | null
  /** The CLI asks for the code from the sign-in page (the browser could not reach back). */
  waitingForCode: boolean
  log: string[]
  startedAt: number
  endedAt: number | null
}

export interface SetupView {
  ccswap: string | null
  claude: { found: boolean; loggedIn: boolean; email: string | null }
  /** The default Claude Code login is one of ccswap's accounts. */
  currentInCcswap: boolean
  /** ccswap is there and holds at least one account: bindings can be made. */
  ready: boolean
  job: JobView | null
}

export interface Health {
  router: 'ok' | 'outdated' | 'none'
  routerDetail: string
  ccswap: boolean
  orcaCli: boolean
  /** The Orca CLI the plugin uses, when it found one. */
  orcaCliPath: string | null
  known: number
  scanning: boolean
}

export interface RouterState {
  providers: ProviderState[]
  workspace: WorkspaceRow | null
  /** Shown when the focused workspace is not known yet (or none is focused). */
  workspaceNote: string | null
  /** Set when the focused workspace is on another host: its bindings live there, not here. */
  remote: RemoteRow | null
  bots: BotRow[]
  projects: ProjectRow[]
  launches: LaunchRow[]
  health: Health
  setup: SetupView
}

type Ws = { workspaceId: string | null }

declare module 'orca' {
  interface PluginRequests {
    /** Everything the panel shows; `workspaceId` is the focused workspace, when there is one. */
    'state.get': { input: Ws; output: RouterState }
    /** Binds a folder to an account of one provider, then the new state. */
    'bind': { input: Ws & { provider: Provider; path: string; email: string }; output: RouterState }
    /** Removes a folder's binding for one provider, then the new state. */
    'unbind': { input: Ws & { provider: Provider; path: string }; output: RouterState }
    /** Installs ccswap when it is missing (uv / pipx / uv's installer), then imports the
     *  current Claude Code login. Answers at once; the job reports through `state.changed`. */
    'setup.install': { input: Ws; output: RouterState }
    /** Signs in another account (browser) in a throwaway profile and adds it to ccswap. */
    'account.add': { input: Ws & { provider: Provider; email?: string }; output: RouterState }
    /** Renews a saved login: `ccswap relogin` for Claude, a fresh sign-in for Codex. */
    'account.relogin': { input: Ws & { provider: Provider; number: number; email: string }; output: RouterState }
    /** `ccswap agy add`: the Antigravity login the machine has now. */
    'account.importAgy': { input: Ws; output: RouterState }
    /** The code from the sign-in page, when the CLI asks for it. */
    'job.code': { input: Ws & { code: string }; output: RouterState }
    'job.cancel': { input: Ws; output: RouterState }
    'job.dismiss': { input: Ws; output: RouterState }
    /** Re-reads accounts and asks Orca about every workspace again. */
    'refresh': { input: Ws; output: RouterState }
  }
  interface PluginPanelEvents {
    /** Bindings, accounts or the launch log changed: ask for the state again. */
    'state.changed': { at: number }
  }
}
