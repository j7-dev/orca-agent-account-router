// Which Claude account a place uses. Pure: no I/O, so the launch hook can call it without
// waiting, and the tests can pin it down. Mirrors ~/.local/share/claude-router/claude, so the
// panel says what the router will do.

/** One ccswap directory mapping (ccswap's mappings.json). */
export interface Mapping {
  path: string
  email: string
}

/** ~/.config/claude-router/deepseek-paths and deepseek-bots. */
export interface DeepseekRules {
  paths: string[]
  bots: string[]
}

/** A folder an agent runs in: a workspace, or one of the workspaces above it. */
export interface Place {
  path: string
  /** The main repo a git worktree belongs to (from `git --git-common-dir`), when it is one. */
  gitRoot?: string | null
  /** The Orca bot's name, when the place is under ~/.orca/bots/<slug>. */
  botName?: string | null
  /** A name to show for it. */
  name?: string | null
}

export type Source = 'deepseek' | 'direct' | 'project' | 'ancestor' | 'inherited' | 'default'

export interface Resolution {
  source: Source
  /** The ccswap account, for direct / project / ancestor / inherited. */
  email: string | null
  /** The mapping that matched. */
  matchedPath: string | null
  /** For `inherited`: the workspace above whose binding is used. */
  via: Place | null
  /** For `deepseek`: which rule, `path:<dir>` or `bot:<name>`. */
  deepseek: string | null
}

const isWindowsPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')

/** A path with `/` separators and no trailing separator; Windows paths (case-insensitive)
 *  lower-cased. For comparing only: what is stored and shown keeps its own spelling. */
export function normPath(p: string): string {
  let q = p.replace(/\\/g, '/')
  if (q.length > 1) q = q.replace(/\/+$/, '')
  if (/^[A-Za-z]:$/.test(q)) q += '/'
  return isWindowsPath(p) ? q.toLowerCase() : q
}

export const samePath = (a: string, b: string) => normPath(a) === normPath(b)

/** `/home/me/x`, `C:\\Users\\me\\x` or `\\\\server\\share`. */
export const isAbsolutePath = (p: string) => p.startsWith('/') || isWindowsPath(p)

const trimSlash = normPath

/** True when `path` is `dir` or inside it. */
export function within(path: string, dir: string): boolean {
  const p = trimSlash(path)
  const d = trimSlash(dir)
  return p === d || p.startsWith(d.endsWith('/') ? d : d + '/')
}

/** The longest mapping that holds any of the candidate paths, as the router's jq does. */
export function matchMapping(mappings: readonly Mapping[], candidates: readonly (string | null | undefined)[]): Mapping | null {
  const paths = candidates.filter((c): c is string => !!c)
  let best: Mapping | null = null
  for (const m of mappings) {
    if (!paths.some((p) => within(p, m.path))) continue
    if (!best || trimSlash(m.path).length > trimSlash(best.path).length) best = m
  }
  return best
}

/** The DeepSeek rule a place hits, or null. Only the place itself counts, never its parents. */
export function deepseekFor(place: Place, rules: DeepseekRules): string | null {
  for (const dir of rules.paths) {
    if ([place.path, place.gitRoot].some((c) => c && within(c, dir))) return `path:${dir}`
  }
  if (place.botName && rules.bots.includes(place.botName)) return `bot:${place.botName}`
  return null
}

function bound(place: Place, mappings: readonly Mapping[]): Pick<Resolution, 'source' | 'email' | 'matchedPath'> | null {
  const hit = matchMapping(mappings, [place.path, place.gitRoot])
  if (!hit) return null
  const m = trimSlash(hit.path)
  const source: Source =
    m === trimSlash(place.path) ? 'direct' : place.gitRoot && m === trimSlash(place.gitRoot) ? 'project' : 'ancestor'
  return { source, email: hit.email, matchedPath: hit.path }
}

/** The router's order: DeepSeek, then the place's own binding, then the nearest bound parent
 *  workspace (at most three up, ccswap only), then Orca's own account. */
export function resolveAccount(
  self: Place,
  parents: readonly Place[],
  mappings: readonly Mapping[],
  rules: DeepseekRules
): Resolution {
  const none = { email: null, matchedPath: null, via: null, deepseek: null }
  const ds = deepseekFor(self, rules)
  if (ds) return { ...none, source: 'deepseek', deepseek: ds }
  const own = bound(self, mappings)
  if (own) return { ...none, ...own }
  for (const parent of parents.slice(0, 3)) {
    const up = bound(parent, mappings)
    if (up) return { ...none, source: 'inherited', email: up.email, matchedPath: up.matchedPath, via: parent }
  }
  return { ...none, source: 'default' }
}

/** One line on where the account comes from, for the panel and CLAUDE_ROUTER_VIA. */
export function describe(r: Resolution): string {
  switch (r.source) {
    case 'deepseek':
      return `DeepSeek 規則（${r.deepseek}）`
    case 'direct':
      return '直接綁定此目錄'
    case 'project':
      return `專案綁定（原 repo ${r.matchedPath}）`
    case 'ancestor':
      return `所在資料夾綁定（${r.matchedPath}，含子目錄）`
    case 'inherited':
      return `沿用上層 workspace「${r.via?.name || r.via?.path}」（${r.matchedPath}）`
    default:
      return 'Orca 預設帳號輪替'
  }
}

/** Why a bound account may not work: gone from ccswap, or it needs signing in again. `accounts`
 *  is null while the list has not been read yet: no warning then. */
export function accountWarning(email: string | null, accounts: readonly { email: string; needsRelogin: boolean }[] | null): string | null {
  if (!email || !accounts) return null
  const hit = accounts.find((a) => a.email === email)
  if (!hit) return 'ccswap 沒有此帳號'
  return hit.needsRelogin ? '此帳號需要重新登入' : null
}

/** Parses ~/.config/claude-router/deepseek-* : one entry a line, `#` comments, `~` for home. */
export function parseRuleLines(text: string, home: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/#.*/, '').trim())
    .filter(Boolean)
    .map((l) => (l.startsWith('~') ? home + l.slice(1) : l))
}

/** ccswap's mappings.json: `{ mappings: { "<path>": { email } } }`. */
export function parseMappings(json: unknown): Mapping[] {
  const raw = (json as { mappings?: Record<string, { email?: unknown }> } | null)?.mappings
  if (!raw || typeof raw !== 'object') return []
  return Object.entries(raw)
    .filter(([, v]) => v && typeof v.email === 'string')
    .map(([path, v]) => ({ path, email: v.email as string }))
}
