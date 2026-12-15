// Workspaces on another machine. Orca names each workspace's host (`workspace.list` → hostId):
// `local` (or null) is this machine, `ssh:…` an SSH host, `runtime:…` a paired Orca server.
// This worker only reads this machine's bots, ccswap mappings and DeepSeek rules, so for a
// workspace elsewhere it must not show "unbound" (it cannot know) nor rewrite the launch with
// this machine's ccswap path: the plugin installed on that host decides there.
import type { RemoteRow } from './protocol'
import { samePath } from './resolve'

export type HostKind = 'local' | 'ssh' | 'runtime' | 'other'

export function hostKind(hostId: string | null | undefined): HostKind {
  if (!hostId || hostId === 'local') return 'local'
  if (hostId.startsWith('ssh:')) return 'ssh'
  if (hostId.startsWith('runtime:')) return 'runtime'
  return 'other'
}

/** A short name for the host: the SSH target, or "遠端 Orca 主機" for a paired server. */
export function hostLabel(hostId: string): string {
  const kind = hostKind(hostId)
  const rest = hostId.slice(hostId.indexOf(':') + 1)
  if (kind === 'ssh') return rest ? `SSH 主機 ${rest}` : 'SSH 主機'
  if (kind === 'runtime') return '遠端 Orca 主機'
  return `遠端主機（${hostId}）`
}

export function remoteRow(hostId: string, ws: { id: string; name: string | null; path: string }): RemoteRow {
  const kind = hostKind(hostId)
  return {
    workspaceId: ws.id,
    name: ws.name,
    path: ws.path,
    hostId,
    hostLabel: hostLabel(hostId),
    kind: kind === 'local' ? 'other' : kind
  }
}

/** What the panel and the status bar say about a remote workspace. */
export function remoteAdvice(row: RemoteRow): string {
  return (
    `這個 workspace 在${row.hostLabel}上，它的 bot、目錄綁定與 ccswap 帳號都在那台機器，` +
    '本機這份 plugin 讀不到，所以這裡不顯示綁定。' +
    `請在${row.hostLabel}的 Orca 也安裝並核准 Agent Account Router，再到那台的「Agent 帳號」面板查看或設定。`
  )
}

/** The workspaces Orca lists that are on another host. */
export function remoteHosts(rows: readonly { id: string; name: string; path: string; hostId: string | null }[]): RemoteRow[] {
  return rows
    .filter((r) => r.hostId && hostKind(r.hostId) !== 'local')
    .map((r) => remoteRow(r.hostId as string, { id: r.id, name: r.name || null, path: r.path }))
}

/** A workspace on this machine, as `workspace.list` gives it (Q10 / Q2). */
export interface LocalRow {
  id: string
  name: string | null
  path: string
}

/** The workspaces Orca lists that are on this machine (hostId `local` or empty). */
export function localHosts(rows: readonly { id: string; name: string; path: string; hostId: string | null }[]): LocalRow[] {
  return rows.filter((r) => hostKind(r.hostId) === 'local').map((r) => ({ id: r.id, name: r.name || null, path: r.path }))
}

/** The repo id of a `<repoId>::<path>` workspace id, or null for a plain one. */
const repoOf = (id: string): string | null => (id.includes('::') ? id.slice(0, id.indexOf('::')) : null)

/** The remote row for a workspace id as hooks and `workspace.readContext` give it. Those ids are
 *  not always `workspace.list`'s (a worktree's is `<repoId>::<path>`), so the path counts too.
 *  A match on the path alone is checked again (Q10): when both ids carry a repo id they must be
 *  the same, and otherwise a workspace of this machine (`locals`) at that path means it is here. */
export function findRemote(rows: readonly RemoteRow[], workspaceId: string, locals: readonly LocalRow[] = []): RemoteRow | null {
  const exact = rows.find((r) => r.workspaceId === workspaceId)
  if (exact) return exact
  const byPath = (r: RemoteRow) => (!!r.path && workspaceId.endsWith(`::${r.path}`)) || r.workspaceId.endsWith(`::${workspaceId}`)
  const confirmed = (r: RemoteRow) => {
    const mine = repoOf(workspaceId)
    const theirs = repoOf(r.workspaceId)
    if (mine !== null && theirs !== null) return mine === theirs
    return !locals.some((l) => samePath(l.path, r.path))
  }
  return rows.find((r) => byPath(r) && confirmed(r)) ?? null
}

/** When the focused workspace cannot be found at all: the usual cause is that it is remote. */
export const UNKNOWN_WORKSPACE_NOTE =
  '還查不到這個 workspace 的路徑。若它在遠端主機（SSH 或配對的 Orca 主機）上，帳號由那台的 plugin 決定：' +
  '請在那台的 Orca 也安裝並核准 Agent Account Router。若在本機，可能是 Orca CLI 沒回應，按重新整理再試。'
