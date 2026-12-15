// Sample states for the panel's check scenarios and tests. Not loaded by Orca.
import type { ProviderState, RouterState } from './protocol'

const claude: ProviderState = {
  id: 'claude',
  label: 'Claude Code',
  supported: true,
  note: null,
  installed: true,
  accounts: [
    { number: 1, email: 'me@example.com', active: true, needsRelogin: false, plan: 'Max 5x' },
    { number: 2, email: 'work@example.com', active: false, needsRelogin: true, plan: 'Ultra' },
    { number: 3, email: 'team@example.com', active: false, needsRelogin: false, plan: 'Ultra' }
  ],
  bindings: [
    { path: '/home/me/.orca/bots/ui', email: 'team@example.com' },
    { path: '/home/me/DEV', email: 'me@example.com' }
  ],
  current: {
    source: 'inherited',
    email: 'team@example.com',
    matchedPath: '/home/me/.orca/bots/ui',
    detail: '沿用上層 workspace「UI 主管」（/home/me/.orca/bots/ui）',
    warning: null
  }
}

const codex: ProviderState = {
  id: 'codex',
  label: 'Codex',
  supported: true,
  note: 'Codex 的目錄綁定存在 plugin 裡（ccswap 沒有 Codex 的 map）；只對 Orca 啟動的 Codex 生效。',
  installed: true,
  accounts: [
    { number: 1, email: 'me@example.com', active: true, needsRelogin: false, plan: 'pro' },
    { number: 2, email: 'client@example.com', active: false, needsRelogin: false, plan: 'plus' }
  ],
  bindings: [{ path: '/home/me/DEV/site', email: 'client@example.com' }],
  current: { source: 'project', email: 'client@example.com', matchedPath: '/home/me/DEV/site', detail: '專案綁定（原 repo /home/me/DEV/site）', warning: null }
}

const agy: ProviderState = {
  id: 'agy',
  label: 'Antigravity',
  supported: false,
  note: 'ccswap 目前只能切換 Antigravity 全機共用的登入，沒有「單一程序用指定帳號」的 agy run，所以無法依目錄綁定。ccswap 之後支援時這裡會自動啟用。',
  installed: false,
  accounts: [],
  bindings: [],
  current: { source: 'default', email: null, matchedPath: null, detail: 'Orca 預設帳號輪替', warning: null }
}

export const sample: RouterState = {
  providers: [claude, codex, agy],
  workspace: {
    workspaceId: 'repo::/home/me/orca/workspaces/site/goby',
    name: 'Site UI audit',
    path: '/home/me/orca/workspaces/site/goby',
    gitRoot: '/home/me/DEV/site'
  },
  workspaceNote: null,
  remote: null,
  bots: [
    { slug: 'ui', name: 'UI 主管', path: '/home/me/.orca/bots/ui', deepseek: false },
    { slug: 'any', name: '啥都能做', path: '/home/me/.orca/bots/any', deepseek: true }
  ],
  projects: [{ id: 'p1', name: 'site', path: '/home/me/DEV/site' }],
  launches: [
    { at: 1765800000000, provider: 'claude', workspaceId: 'w1', name: 'Site UI audit', email: 'team@example.com', source: 'inherited', detail: '沿用上層 workspace「UI 主管」' },
    { at: 1765790000000, provider: 'codex', workspaceId: 'w2', name: 'site', email: 'client@example.com', source: 'project', detail: '專案綁定（原 repo /home/me/DEV/site）' }
  ],
  health: { router: 'none', routerDetail: '沒有路由器腳本', ccswap: true, orcaCli: true, orcaCliPath: '/opt/Orca/resources/bin/orca-ide', known: 42, scanning: false },
  setup: {
    ccswap: '/home/me/.local/bin/ccswap',
    claude: { found: true, loggedIn: true, email: 'me@example.com' },
    currentInCcswap: true,
    ready: true,
    job: null
  }
}

/** A machine that has never had ccswap: the worker is installing it. */
export const fresh: RouterState = {
  ...sample,
  providers: sample.providers.map((p) => ({ ...p, supported: false, note: null, accounts: [], bindings: [], current: null })),
  workspace: null,
  workspaceNote: '目前沒有聚焦的 workspace',
  launches: [],
  health: { ...sample.health, ccswap: false },
  setup: {
    ccswap: null,
    claude: { found: true, loggedIn: true, email: 'me@example.com' },
    currentInCcswap: false,
    ready: false,
    job: {
      kind: 'install',
      title: '安裝並設定 ccswap',
      status: 'running',
      message: '用 uv 安裝 ccswap（第一次會一併下載 Python）…',
      url: null,
      waitingForCode: false,
      log: ['$ uv tool install ccswap', 'Resolved 12 packages in 310ms'],
      startedAt: 1765800000000,
      endedAt: null
    }
  }
}

/** Signing in another account; the browser could not call back, so the code is asked for. */
export const signingIn: RouterState = {
  ...sample,
  setup: {
    ...sample.setup,
    job: {
      kind: 'add',
      title: '新增 Claude 帳號',
      status: 'running',
      message: '瀏覽器應該已開啟登入頁；登入後這裡會自動完成',
      url: 'https://claude.ai/oauth/authorize?code=true',
      waitingForCode: true,
      log: ['$ claude auth login', 'Opening browser to sign in…'],
      startedAt: 1765800000000,
      endedAt: null
    }
  }
}

/** The focused workspace is on a paired Orca server: its bindings live there. */
export const onRemote: RouterState = {
  ...sample,
  workspace: null,
  workspaceNote:
    '這個 workspace 在遠端 Orca 主機上，它的 bot、目錄綁定與 ccswap 帳號都在那台機器，本機這份 plugin 讀不到，所以這裡不顯示綁定。請在遠端 Orca 主機的 Orca 也安裝並核准 Agent Account Router，再到那台的「Agent 帳號」面板查看或設定。',
  remote: {
    workspaceId: 'runtime-ws-1',
    name: '行銷 bot',
    path: '/home/me/.orca/bots/seo',
    hostId: 'runtime:abc123',
    hostLabel: '遠端 Orca 主機',
    kind: 'runtime'
  },
  providers: sample.providers.map((p) => ({ ...p, current: null }))
}

/** The focused workspace is bound to a Claude account that needs signing in again (Q5). */
export const staleAccount: RouterState = {
  ...sample,
  providers: sample.providers.map((p) =>
    p.id === 'claude'
      ? {
          ...p,
          bindings: [...p.bindings, { path: sample.workspace!.path, email: 'work@example.com' }],
          current: {
            source: 'direct',
            email: 'work@example.com',
            matchedPath: sample.workspace!.path,
            detail: `直接綁定此目錄（${sample.workspace!.path}）`,
            warning: '此帳號需要重新登入'
          }
        }
      : p
  )
}

/** 沒有聚焦的 workspace（帳號已設定好）。 */
export const unfocused: RouterState = {
  ...sample,
  workspace: null,
  workspaceNote: '目前沒有聚焦的 workspace',
  providers: sample.providers.map((p) => ({ ...p, current: null }))
}

/** 聚焦的 workspace 本身就是 bot「UI 主管」。 */
export const onBot: RouterState = {
  ...sample,
  workspace: { workspaceId: 'bot-ui', name: 'UI 主管', path: '/home/me/.orca/bots/ui', gitRoot: null },
  providers: sample.providers.map((p) =>
    p.id === 'claude'
      ? { ...p, current: { source: 'direct', email: 'team@example.com', matchedPath: '/home/me/.orca/bots/ui', detail: '直接綁定此目錄', warning: null } }
      : p
  )
}
