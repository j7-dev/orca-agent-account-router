// Who dispatched which workspace. `orca worktree list` does not carry the parent, so each
// workspace is asked once with `orca worktree show` and remembered (in orca.storage too, so a
// restarted worker answers the launch hook straight away).
import { botSlugOf, gitRootOf, showWorktree, type Bot, type WorktreeInfo } from './system'
import type { Place } from './resolve'

export interface Node {
  id: string
  path: string
  name: string | null
  parent: string | null
  gitRoot: string | null
  at: number
}

export type Snapshot = Record<string, Node>

/** A node as the resolver sees it: the bot it belongs to comes from its folder. */
export function placeOf(n: Node, bots: readonly Bot[]): Place {
  const slug = botSlugOf(n.path)
  return { path: n.path, gitRoot: n.gitRoot, name: n.name, botName: slug ? (bots.find((b) => b.slug === slug)?.name ?? null) : null }
}

const TIMED_OUT = Symbol('timed out')

/** `job`, or TIMED_OUT when it has not settled within `ms` (real time, as Orca's hook deadline). */
function within<T>(job: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  if (ms <= 0) return Promise.resolve(TIMED_OUT)
  let timer: ReturnType<typeof setTimeout> | undefined
  const out = new Promise<typeof TIMED_OUT>((resolve) => (timer = setTimeout(() => resolve(TIMED_OUT), ms)))
  return Promise.race([job, out]).finally(() => clearTimeout(timer))
}

export class Topology {
  /** By selector (`id:<workspaceId>`, `folder:<uuid>`, ...) and by plain id. */
  private nodes = new Map<string, Node>()
  /** Workspaces the CLI has answered for while their git lookup is still running (Q6): usable
   *  for an answer now, never saved (a null gitRoot written for good would lose project bindings). */
  private provisional = new Map<string, Node>()
  private pending = new Map<string, Promise<Node | null>>()

  /** `onLate`: a lookup that outlived ensureChain's budget has since been recorded. */
  constructor(
    private readonly cli: () => Promise<string | null>,
    private readonly onLate: () => void = () => {}
  ) {}

  load(snapshot: Snapshot | null | undefined): void {
    for (const [key, node] of Object.entries(snapshot ?? {})) {
      if (node && typeof node.path === 'string') this.nodes.set(key, node)
    }
  }

  /** The recorded nodes (provisional ones are left out). */
  snapshot(): Snapshot {
    return Object.fromEntries(this.nodes)
  }

  get size(): number {
    return new Set([...this.nodes.values()].map((n) => n.id)).size
  }

  private lookup(key: string): Node | undefined {
    return this.nodes.get(key) ?? this.provisional.get(key)
  }

  /** A workspace's own node, by its id as hooks and events give it. */
  get(workspaceId: string): Node | undefined {
    return this.lookup(workspaceId) ?? this.lookup(`id:${workspaceId}`)
  }

  private getSel(selector: string): Node | undefined {
    return this.lookup(selector) ?? (selector.startsWith('id:') ? this.lookup(selector.slice(3)) : undefined)
  }

  /** Asks the CLI about one workspace (shared while in flight). The node is provisional between
   *  the CLI's answer and git's (git has its own 3 s limit). */
  fetch(selector: string, timeoutMs = 4000): Promise<Node | null> {
    const inflight = this.pending.get(selector)
    if (inflight) return inflight
    const job = (async () => {
      const cli = await this.cli()
      if (!cli) return null
      const info: WorktreeInfo | null = await showWorktree(cli, selector, timeoutMs)
      if (!info) return null
      const draft: Node = { ...info, gitRoot: null, at: Date.now() }
      this.provisional.set(selector, draft)
      this.provisional.set(info.id, draft)
      try {
        const node: Node = { ...draft, gitRoot: await gitRootOf(info.path), at: Date.now() }
        this.nodes.set(selector, node)
        this.nodes.set(info.id, node)
        return node
      } finally {
        this.provisional.delete(selector)
        this.provisional.delete(info.id)
      }
    })().finally(() => this.pending.delete(selector))
    this.pending.set(selector, job)
    return job
  }

  /** Fetches the workspace and the ones above it (three at most) that are not known yet, all
   *  within `timeoutMs` (CLI and git lookups alike). `timedOut`: some of it did not answer in
   *  time; what did not is treated as not there, and recorded later in the background. */
  async ensureChain(workspaceId: string, timeoutMs: number): Promise<{ timedOut: boolean }> {
    const deadline = Date.now() + timeoutMs
    let timedOut = false
    const known = async (selector: string, find: () => Node | undefined): Promise<Node | undefined> => {
      const had = find()
      if (had) return had
      // The CLI lookup keeps its own limit: when the budget runs out first it goes on, and what
      // it learns is kept for the next launch.
      const job = this.fetch(selector)
      if ((await within(job, deadline - Date.now())) === TIMED_OUT) {
        timedOut = true
        void job.then((n) => n && this.onLate(), () => {})
      }
      return find()
    }
    let node = await known(`id:${workspaceId}`, () => this.get(workspaceId))
    for (let i = 0; i < 3 && node?.parent; i++) {
      const parent = node.parent
      if (!this.getSel(parent) && deadline - Date.now() < 150) return { timedOut: true }
      node = await known(parent, () => this.getSel(parent))
    }
    return { timedOut }
  }

  /** The place itself and its parents (nearest first), from what is known now. */
  places(workspaceId: string, bots: readonly Bot[]): { self: Place | null; parents: Place[] } {
    const toPlace = (n: Node): Place => placeOf(n, bots)
    const node = this.get(workspaceId)
    if (!node) return { self: null, parents: [] }
    const parents: Place[] = []
    let cur: Node | undefined = node
    for (let i = 0; i < 3 && cur?.parent; i++) {
      cur = this.getSel(cur.parent)
      if (cur) parents.push(toPlace(cur))
    }
    return { self: toPlace(node), parents }
  }

  /** Refreshes every listed workspace a few at a time; the CLI call takes ~0.3 s each. */
  async refreshAll(ids: readonly string[], concurrency = 4): Promise<void> {
    const queue = [...ids]
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) await this.fetch(`id:${id}`)
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
  }

  forget(workspaceId: string): void {
    // By id, not by object: after `load` the selector key and the id key hold separate copies.
    const node = this.get(workspaceId)
    if (!node) return
    for (const map of [this.nodes, this.provisional]) for (const [key, n] of map) if (n.id === node.id) map.delete(key)
  }
}
