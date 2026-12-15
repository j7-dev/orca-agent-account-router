// The panel, in two views. 「目前」: the focused workspace — which account each agent ccswap manages
// (Claude Code, Codex, Antigravity) uses there and why, with pickers to bind this folder, its
// project or, when it is a bot, that bot. 「管理」: every bot, project, other folder and account,
// the launch log. No build step: Orca compiles it on load.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  CodeView,
  Collapsible,
  EmptyState,
  host,
  IconButton,
  Input,
  KeyValue,
  Link,
  on,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Tab,
  Table,
  Tabs,
  Text,
  type OrcaNode,
  type PanelContext
} from 'orca'
import './protocol'
import type { AccountRow, Provider, ProviderState, RouterState } from './protocol'
import { isAbsolutePath, samePath } from './resolve'

const state = atom<RouterState | null>(null)
const focused = atom<string | null>(null)
const busy = atom(false)
const failure = atom<string | null>(null)
const provider = atom<Provider>('provider', 'claude', { persist: 'plugin' })
const tab = atom('tab', 'bots', { persist: 'plugin' })
/** 「目前」or「管理」. Not persisted: opening the panel always starts on the focused workspace. */
type View = 'current' | 'manage'
const view = atom<View>('view', 'current')
const newPath = atom('newPath', '')
const newEmail = atom('newEmail', '')
const loginCode = atom('loginCode', '')

/** Select options must not be empty strings. */
const UNBOUND = '__unbound__'

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function load(): Promise<void> {
  try {
    set(state, await plugin.request('state.get', { workspaceId: read(focused) }))
    set(failure, null)
  } catch (err) {
    set(failure, message(err))
  }
}

/** Runs one change through the worker; the answer is the new state. */
async function act(job: () => Promise<RouterState>): Promise<void> {
  if (read(busy)) return
  set(busy, true)
  try {
    set(state, await job())
    set(failure, null)
  } catch (err) {
    set(failure, message(err))
  } finally {
    set(busy, false)
  }
}

const ws = () => ({ workspaceId: read(focused) })

const choose = (p: Provider, path: string, email: string) =>
  act(() => (email === UNBOUND ? plugin.request('unbind', { ...ws(), provider: p, path }) : plugin.request('bind', { ...ws(), provider: p, path, email })))

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('state.changed', () => void load()))
  ctx.subscriptions.push(
    on('workspace.changed', ({ context }) => {
      set(focused, context?.workspaceId ?? null)
      void load()
    })
  )
  void host
    .call('workspace.readContext', {})
    .then((c) => set(focused, c?.workspaceId ?? null))
    .catch(() => set(focused, null))
    .finally(() => void load())
}

function accountOptions(accounts: readonly AccountRow[], current: string | null) {
  const options = [{ value: UNBOUND, label: '（未綁定：預設帳號）' }]
  for (const a of accounts) {
    options.push({ value: a.email, label: `${a.number}: ${a.email}${a.needsRelogin ? '（需重新登入）' : ''}` })
  }
  // A binding to an account ccswap no longer has still shows.
  if (current && !accounts.some((a) => a.email === current)) options.push({ value: current, label: `${current}（ccswap 沒有此帳號）` })
  return options
}

function Picker(props: { p: ProviderState; label: string; path: string; email: string | null }) {
  return (
    <Select
      label={props.label}
      labelHidden
      value={props.email ?? UNBOUND}
      options={accountOptions(props.p.accounts, props.email)}
      disabled={read(busy) || !props.p.supported || props.p.accounts.length === 0}
      onChange={(v) => void choose(props.p.id, props.path, v)}
    />
  )
}

const emailAt = (p: ProviderState, path: string) => p.bindings.find((b) => samePath(b.path, path))?.email ?? null

const SOURCE_TONE = {
  deepseek: 'warning',
  direct: 'success',
  project: 'success',
  ancestor: 'accent',
  inherited: 'accent',
  default: 'neutral'
} as const

// ---------------------------------------------------------------- setup & jobs

function SetupCard(props: { s: RouterState }) {
  const st = props.s.setup
  const running = st.job?.status === 'running'
  if (st.ready) return null
  const total = props.s.providers.reduce((n, p) => n + p.accounts.length, 0)
  const steps = [
    { label: '1. ccswap（管理多個帳號的工具）', value: st.ccswap ? '已安裝' : running ? '安裝中…' : '尚未安裝', tone: st.ccswap ? 'success' : 'warning' },
    {
      label: '2. Claude Code 登入',
      value: !st.claude.found ? '找不到 Claude Code' : st.claude.loggedIn ? (st.claude.email ?? '已登入') : '尚未登入',
      tone: st.claude.loggedIn ? 'success' : 'warning'
    },
    { label: '3. 帳號加入 ccswap', value: total ? `${total} 個帳號` : '還沒有', tone: total ? 'success' : 'warning' }
  ] as const
  return (
    <Card title="第一次使用：設定帳號切換" description="plugin 會自動安裝 ccswap，並把這台電腦目前登入的 Claude / Codex 帳號加進去">
      <Stack gap="sm">
        <KeyValue items={steps.map((x) => ({ label: x.label, value: x.value, tone: x.tone }))} />
        <Row gap="xs" wrap>
          {!st.ccswap || (st.claude.loggedIn && !st.currentInCcswap) ? (
            <Button disabled={running || read(busy)} onPress={() => void act(() => plugin.request('setup.install', ws()))}>
              {st.ccswap ? '把目前的帳號加入 ccswap' : '自動安裝並設定'}
            </Button>
          ) : null}
          {st.ccswap && st.claude.found && !st.claude.loggedIn ? (
            <Button disabled={running || read(busy)} onPress={() => void act(() => plugin.request('account.add', { ...ws(), provider: 'claude' }))}>
              登入第一個 Claude 帳號
            </Button>
          ) : null}
        </Row>
      </Stack>
    </Card>
  )
}

async function sendCode(code: string): Promise<void> {
  if (!code.trim()) return
  await act(() => plugin.request('job.code', { ...ws(), code }))
  if (!read(failure)) set(loginCode, '')
}

function JobCard(props: { s: RouterState }) {
  const job = props.s.setup.job
  if (!job) return null
  const tone = job.status === 'running' ? 'accent' : job.status === 'done' ? 'success' : job.status === 'failed' ? 'danger' : 'neutral'
  const code = read(loginCode)
  return (
    <Callout tone={tone} title={job.title}>
      <Stack gap="xs">
        <Row gap="xs">
          {job.status === 'running' ? <Spinner label="進行中" labelHidden /> : null}
          <Text size="xs">{job.message}</Text>
        </Row>
        {job.status === 'running' && job.url ? (
          <Row gap="xs" wrap>
            <Text size="xs" muted>
              瀏覽器沒開？
            </Text>
            <Link href={job.url}>開啟登入頁</Link>
          </Row>
        ) : null}
        {job.status === 'running' && job.waitingForCode ? (
          <Row gap="xs">
            <Input label="登入頁顯示的代碼" placeholder="貼上代碼後按 Enter" value={code} onChange={(v) => set(loginCode, v)} onSubmit={(v) => void sendCode(v)} />
            <Button size="sm" disabled={!code.trim()} onPress={() => void sendCode(code)}>
              送出
            </Button>
          </Row>
        ) : null}
        {job.log.length ? (
          <Collapsible title="詳細紀錄" defaultOpen={job.status === 'failed'}>
            <CodeView code={job.log.slice(-15).join('\n')} label="紀錄" maxHeight="sm" wrap />
          </Collapsible>
        ) : null}
        <Row gap="xs">
          {job.status === 'running' ? (
            <Button size="sm" variant="ghost" onPress={() => void act(() => plugin.request('job.cancel', ws()))}>
              取消
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onPress={() => void act(() => plugin.request('job.dismiss', ws()))}>
              關閉
            </Button>
          )}
        </Row>
      </Stack>
    </Callout>
  )
}

function Health(props: { s: RouterState }) {
  const h = props.s.health
  return (
    <Stack gap="xs">
      {h.router === 'outdated' ? (
        <Callout tone="warning" title="舊版路由器腳本">
          <Text size="xs">{h.routerDetail}</Text>
        </Callout>
      ) : null}
      {!h.orcaCli ? (
        <Callout tone="warning" title="找不到 Orca CLI">
          <Text size="xs">
            查不到 worker 是誰派出來的，派出的 worker 不會沿用上層的帳號（目錄與專案綁定仍有效）。在 Orca 的 Settings 裡註冊 CLI 後按重新整理；或設定環境變數 ORCA_CLI_COMMAND 指向 orca（Windows 為 orca.cmd）。
          </Text>
        </Callout>
      ) : null}
    </Stack>
  )
}

// ---------------------------------------------------------------- the focused workspace

function Overview(props: { s: RouterState }) {
  const w = props.s.workspace
  const r = props.s.remote
  if (r) {
    return (
      <Callout tone="warning" title={`這個 workspace 在${r.hostLabel}上`}>
        <Stack gap="xs">
          <Text size="sm">{props.s.workspaceNote ?? ''}</Text>
          <KeyValue
            items={[
              ...(r.name ? [{ label: 'workspace', value: r.name }] : []),
              { label: '路徑', value: r.path, code: true },
              { label: '主機', value: r.hostId, code: true }
            ]}
          />
          <Text muted size="xs">「管理」裡的 Bots、專案與其他目錄是本機的設定，不適用於這個 workspace。</Text>
        </Stack>
      </Callout>
    )
  }
  if (!w) {
    const note = props.s.workspaceNote
    return (
      <Card title="目前 workspace">
        <Stack gap="sm">
          <Text>目前沒有聚焦的 workspace</Text>
          {note && note !== '目前沒有聚焦的 workspace' ? <Text muted size="xs">{note}</Text> : null}
          <Row>
            <Button variant="outline" onPress={() => set(view, 'manage')}>
              管理全部綁定
            </Button>
          </Row>
        </Stack>
      </Card>
    )
  }
  return (
    <Card title={`目前 workspace：${w.name ?? w.path}`}>
      <KeyValue
        items={[
          ...props.s.providers
            .filter((p) => p.supported && p.current)
            .map((p) => ({
              label: p.label,
              value: p.current!.source === 'deepseek' ? 'DeepSeek' : (p.current!.email ?? '預設帳號'),
              tone: p.current!.warning ? 'warning' : SOURCE_TONE[p.current!.source]
            })),
          { label: '路徑', value: w.path, code: true },
          ...(w.gitRoot && w.gitRoot !== w.path ? [{ label: '原 repo', value: w.gitRoot, code: true }] : [])
        ]}
      />
    </Card>
  )
}

function Current(props: { s: RouterState; p: ProviderState }) {
  const { p } = props
  const w = props.s.workspace
  if (!w || !p.current) return null
  const c = p.current
  const ownBinding = c.source === 'direct' || c.source === 'project' || c.source === 'ancestor'
  const project = w.gitRoot && w.gitRoot !== w.path ? w.gitRoot : null
  // The workspace is an Orca bot (or a worktree of one): its binding menu is that bot's.
  const bot = props.s.bots.find((b) => samePath(b.path, w.path) || (project !== null && samePath(b.path, project))) ?? null
  const botIsHere = bot !== null && samePath(bot.path, w.path)
  return (
    <Stack gap="sm">
      <KeyValue
        items={[
          { label: '帳號', value: c.source === 'deepseek' ? 'DeepSeek' : (c.email ?? '預設帳號'), tone: SOURCE_TONE[c.source] },
          { label: '來源', value: c.detail }
        ]}
      />
      {c.warning ? (
        <Callout tone="warning" title="帳號可能無法使用">
          <Text size="xs">{c.warning}。啟動時仍會用這個帳號；請到「管理」的「帳號」分頁重新登入，或改綁其他帳號。</Text>
        </Callout>
      ) : null}
      {c.source === 'deepseek' ? <Text muted size="xs">DeepSeek 規則優先於帳號綁定（~/.config/claude-router/deepseek-*）。</Text> : null}
      {bot ? (
        <Stack gap="xs">
          <Row gap="xs">
            <Text size="xs" weight="medium">{`綁定此 bot「${bot.name}」`}</Text>
            {bot.deepseek && p.id === 'claude' ? <Badge tone="warning">DeepSeek</Badge> : null}
          </Row>
          <Picker p={p} label={`${bot.name} 的 ${p.label} 帳號`} path={bot.path} email={emailAt(p, bot.path)} />
        </Stack>
      ) : null}
      {botIsHere ? null : (
        <Stack gap="xs">
          <Text size="xs" weight="medium">綁定此目錄</Text>
          <Picker p={p} label={`此目錄的 ${p.label} 帳號`} path={w.path} email={c.source === 'direct' ? c.email : null} />
        </Stack>
      )}
      {project && !(bot && !botIsHere) ? (
        <Stack gap="xs">
          <Text size="xs" weight="medium">綁定整個專案（原 repo，含所有 worktree）</Text>
          <Picker p={p} label={`專案的 ${p.label} 帳號`} path={project} email={c.source === 'project' ? c.email : null} />
        </Stack>
      ) : null}
      {ownBinding && c.matchedPath ? (
        <Row>
          <Button variant="outline" tone="danger" size="sm" disabled={read(busy)} onPress={() => void choose(p.id, c.matchedPath as string, UNBOUND)}>
            解除 {c.matchedPath}
          </Button>
        </Row>
      ) : null}
    </Stack>
  )
}

// ---------------------------------------------------------------- lists

function Bots(props: { s: RouterState; p: ProviderState }) {
  if (props.s.bots.length === 0) return <EmptyState title="沒有 Orca bot" description="~/.orca/bots 底下沒有 bot.json" />
  return (
    <Stack gap="sm">
      {props.s.bots.map((b) => (
        <Stack key={b.slug} gap="xs">
          <Row gap="xs">
            <Text weight="medium" truncate>
              {b.name}
            </Text>
            <Text muted size="xs">
              {b.slug}
            </Text>
            {b.deepseek && props.p.id === 'claude' ? <Badge tone="warning">DeepSeek</Badge> : null}
          </Row>
          <Picker p={props.p} label={`${b.name} 的 ${props.p.label} 帳號`} path={b.path} email={emailAt(props.p, b.path)} />
        </Stack>
      ))}
    </Stack>
  )
}

function Projects(props: { s: RouterState; p: ProviderState }) {
  if (props.s.projects.length === 0) return <EmptyState title="沒有專案" description="Orca 裡沒有專案，或這版 Orca 沒有 project.list" />
  return (
    <Stack gap="sm">
      {props.s.projects.map((pr) => (
        <Stack key={pr.id} gap="xs">
          <Row gap="xs">
            <Text weight="medium" truncate>
              {pr.name}
            </Text>
            <Text muted size="xs" truncate>
              {pr.path}
            </Text>
          </Row>
          <Picker p={props.p} label={`${pr.name} 的 ${props.p.label} 帳號`} path={pr.path} email={emailAt(props.p, pr.path)} />
        </Stack>
      ))}
    </Stack>
  )
}

function Others(props: { s: RouterState; p: ProviderState }) {
  const { s, p } = props
  const shown = [...s.bots.map((b) => b.path), ...s.projects.map((x) => x.path)]
  const others = p.bindings.filter((b) => !shown.some((x) => samePath(x, b.path)))
  const path = read(newPath)
  const email = read(newEmail)
  const valid = p.accounts.some((a) => a.email === email)
  return (
    <Stack gap="sm">
      {others.length === 0 ? <Text muted>沒有其他目錄綁定。</Text> : null}
      {others.map((o) => (
        <Stack key={o.path} gap="xs">
          <Text size="xs" truncate>
            {o.path}
          </Text>
          <Picker p={p} label={`${o.path} 的 ${p.label} 帳號`} path={o.path} email={o.email} />
        </Stack>
      ))}
      <Card title="新增目錄綁定" description="含子目錄；Orca worktree 會換算回原 repo 比對">
        <Stack gap="xs">
          <Input label="目錄（絕對路徑）" placeholder="/home/you/work/client 或 C:\work\client" value={path} onChange={(v) => set(newPath, v)} />
          <Select
            label={`${p.label} 帳號`}
            value={valid ? email : undefined}
            placeholder="選擇帳號"
            options={p.accounts.map((a) => ({ value: a.email, label: `${a.number}: ${a.email}` }))}
            disabled={!p.supported || p.accounts.length === 0}
            onChange={(v) => set(newEmail, v)}
          />
          <Row>
            <Button
              disabled={read(busy) || !p.supported || !isAbsolutePath(path.trim()) || !valid}
              onPress={async () => {
                await choose(p.id, path.trim(), email)
                if (!read(failure)) set(newPath, '')
              }}
            >
              綁定
            </Button>
          </Row>
        </Stack>
      </Card>
    </Stack>
  )
}

function Accounts(props: { s: RouterState; p: ProviderState }) {
  const { s, p } = props
  const running = s.setup.job?.status === 'running'
  const disabled = running || read(busy) || !s.setup.ccswap
  return (
    <Stack gap="sm">
      {p.accounts.length === 0 ? <Text muted>ccswap 裡還沒有 {p.label} 帳號。</Text> : null}
      {p.accounts.map((a) => (
        <Row key={a.email} justify="between" gap="xs">
          <Stack gap="none">
            <Text weight="medium" truncate>
              {a.number}: {a.email}
            </Text>
            <Text muted size="xs">
              {[a.plan, a.active ? '目前預設登入' : null, a.needsRelogin ? '需要重新登入' : null].filter(Boolean).join(' · ') || '—'}
            </Text>
          </Stack>
          {a.needsRelogin && p.id !== 'agy' ? (
            <Button
              size="sm"
              tone="warning"
              variant="outline"
              disabled={disabled}
              onPress={() => void act(() => plugin.request('account.relogin', { ...ws(), provider: p.id, number: a.number, email: a.email }))}
            >
              重新登入
            </Button>
          ) : null}
        </Row>
      ))}
      <Row>
        {p.id === 'agy' ? (
          <Button icon="add" disabled={disabled} onPress={() => void act(() => plugin.request('account.importAgy', ws()))}>
            匯入目前的 Antigravity 登入
          </Button>
        ) : (
          <Button
            icon="add"
            disabled={disabled || !p.installed}
            onPress={() => void act(() => plugin.request('account.add', { ...ws(), provider: p.id }))}
          >
            新增 {p.label} 帳號
          </Button>
        )}
      </Row>
      <Text muted size="xs">
        {p.id === 'agy'
          ? '先用 agy 登入要加入的帳號，再按上面的按鈕。'
          : !p.installed
            ? `這台電腦沒有 ${p.label}（${p.id}）。`
            : '會開啟瀏覽器登入；登入的帳號只加進 ccswap，不會改掉這台電腦目前預設登入的帳號。'}
      </Text>
    </Stack>
  )
}

function ProviderNote(props: { p: ProviderState }) {
  const { p } = props
  if (!p.note) return null
  return (
    <Callout tone={p.supported ? 'neutral' : 'warning'} title={p.supported ? `${p.label} 說明` : `${p.label} 無法依目錄綁定`}>
      <Text size="xs">{p.note}</Text>
    </Callout>
  )
}

/** One tab per agent, sharing the selected agent between both views. */
function AgentTabs(props: { s: RouterState; render: (p: ProviderState) => OrcaNode }) {
  return (
    <Tabs label="Agent" value={read(provider)} onChange={(v) => set(provider, v as Provider)}>
      {props.s.providers.map((p) => (
        <Tab key={p.id} value={p.id} label={p.label}>
          {props.render(p)}
        </Tab>
      ))}
    </Tabs>
  )
}

/** 「目前」: one agent's account in the focused workspace and its binding menus. */
function CurrentProvider(props: { s: RouterState; p: ProviderState }) {
  const { s, p } = props
  return (
    <Stack gap="md">
      <ProviderNote p={p} />
      {p.supported && s.workspace ? (
        <Card title={`目前 workspace 的 ${p.label} 帳號`}>
          <Current s={s} p={p} />
        </Card>
      ) : null}
    </Stack>
  )
}

/** 「管理」: one agent's bindings for every bot, project and other folder, and its accounts. */
function ManageProvider(props: { s: RouterState; p: ProviderState }) {
  const { s, p } = props
  return (
    <Stack gap="md">
      <ProviderNote p={p} />
      <Tabs label={`${p.label} 綁定`} value={read(tab)} onChange={(v) => set(tab, v)}>
        <Tab value="bots" label="Bots">
          <Bots s={s} p={p} />
        </Tab>
        <Tab value="projects" label="專案">
          <Projects s={s} p={p} />
        </Tab>
        <Tab value="others" label="其他目錄">
          <Others s={s} p={p} />
        </Tab>
        <Tab value="accounts" label="帳號">
          <Accounts s={s} p={p} />
        </Tab>
      </Tabs>
    </Stack>
  )
}

function CurrentView(props: { s: RouterState }) {
  const { s } = props
  if (!s.setup.ready) return null
  return (
    <Stack gap="md">
      <Overview s={s} />
      {s.workspace ? <AgentTabs s={s} render={(p) => <CurrentProvider s={s} p={p} />} /> : null}
    </Stack>
  )
}

function ManageView(props: { s: RouterState }) {
  const { s } = props
  return (
    <Stack gap="md">
      {s.remote ? (
        <Text muted size="xs">
          目前 workspace 在{s.remote.hostLabel}上；以下是本機的設定，不適用於它。
        </Text>
      ) : null}
      <AgentTabs s={s} render={(p) => <ManageProvider s={s} p={p} />} />
      <Collapsible title={`啟動紀錄（${s.launches.length}）`}>
        <Launches s={s} />
      </Collapsible>
      <Text muted size="xs">
        優先順序：DeepSeek 規則（Claude）&gt; 目錄/專案綁定 &gt; 沿用派出它的上層 workspace &gt; 預設帳號。已知 {s.health.known} 個 workspace 的上下層。
      </Text>
    </Stack>
  )
}

/** Shown on top of both views: running jobs, first-run setup, health warnings. */
function Notices(props: { s: RouterState }) {
  return (
    <Stack gap="md">
      <JobCard s={props.s} />
      <SetupCard s={props.s} />
      <Health s={props.s} />
    </Stack>
  )
}

const PROVIDER_NAME: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' }

function Launches(props: { s: RouterState }) {
  return (
    <Table
      label="最近啟動的 agent"
      columns={[
        { key: 'at', label: '時間', minWidth: 'xs' },
        { key: 'agent', label: 'Agent', minWidth: 'xs' },
        { key: 'name', label: 'Workspace' },
        { key: 'email', label: '帳號' },
        { key: 'detail', label: '來源', hideBelow: 'md' }
      ]}
      rows={props.s.launches.map((l, i) => ({
        key: `${l.at}-${i}`,
        cells: {
          at: { type: 'relative', at: l.at },
          agent: PROVIDER_NAME[l.provider ?? 'claude'] ?? '—',
          name: l.name ?? l.workspaceId ?? '—',
          email: l.source === 'deepseek' ? 'DeepSeek' : (l.email ?? '預設'),
          detail: l.detail
        }
      }))}
      emptyText="plugin 啟用後由 Orca 啟動的 agent 會列在這裡"
    />
  )
}

export default function Panel() {
  const s = read(state)
  const err = read(failure)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Text weight="semibold">Agent 帳號路由</Text>
        <Row gap="xs">
          {read(busy) || s?.health.scanning ? <Spinner label="處理中" labelHidden /> : null}
          <IconButton
            icon="refresh"
            label="重新整理（重讀帳號、重新查 workspace 上下層）"
            disabled={read(busy)}
            onPress={() => void act(() => plugin.request('refresh', ws()))}
          />
        </Row>
      </Row>
      {err ? (
        <Callout tone="danger" title="出錯了">
          <Text size="xs">{err}</Text>
        </Callout>
      ) : null}
      {!s ? (
        <Spinner label="讀取中" />
      ) : (
        <Tabs label="檢視" value={read(view)} onChange={(v) => set(view, v === 'manage' ? 'manage' : 'current')}>
          <Tab value="current" label="目前">
            <Stack gap="md">
              <Notices s={s} />
              <CurrentView s={s} />
            </Stack>
          </Tab>
          <Tab value="manage" label="管理">
            <Stack gap="md">
              <Notices s={s} />
              <ManageView s={s} />
            </Stack>
          </Tab>
        </Tabs>
      )}
    </Stack>
  )
}
