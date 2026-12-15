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

export class Topology {
  /** By selector (`id:<workspaceId>`, `folder:<uuid>`, ...) and by plain id. */
  private nodes = new Map<string, Node>()
  private pending = new Map<string, Promise<Node | null>>()

  constructor(private readonly cli: () => Promise<string | null>) {}

  load(snapshot: Snapshot | null | undefined): void {
    for (const [key, node] of Object.entries(snapshot ?? {})) {
      if (node && typeof node.path === 'string') this.nodes.set(key, node)
    }
  }

  snapshot(): Snapshot {
    return Object.fromEntries(this.nodes)
  }

  get size(): number {
    return new Set([...this.nodes.values()].map((n) => n.id)).size
  }

  /** A workspace's own node, by its id as hooks and events give it. */
  get(workspaceId: string): Node | undefined {
    return this.nodes.get(workspaceId) ?? this.nodes.get(`id:${workspaceId}`)
  }

  private getSel(selector: string): Node | undefined {
    return this.nodes.get(selector) ?? (selector.startsWith('id:') ? this.nodes.get(selector.slice(3)) : undefined)
  }

  /** Asks the CLI about one workspace (shared while in flight). */
  fetch(selector: string, timeoutMs = 4000): Promise<Node | null> {
    const inflight = this.pending.get(selector)
    if (inflight) return inflight
    const job = (async () => {
      const cli = await this.cli()
      if (!cli) return null
      const info: WorktreeInfo | null = await showWorktree(cli, selector, timeoutMs)
      if (!info) return null
      const node: Node = { ...info, gitRoot: await gitRootOf(info.path), at: Date.now() }
      this.nodes.set(selector, node)
      this.nodes.set(info.id, node)
      return node
    })().finally(() => this.pending.delete(selector))
    this.pending.set(selector, job)
    return job
  }

  /** Fetches the workspace and the ones above it (three at most) that are not known yet. */
  async ensureChain(workspaceId: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    let node = this.get(workspaceId) ?? (await this.fetch(`id:${workspaceId}`, Math.max(200, deadline - Date.now())))
    for (let i = 0; i < 3 && node?.parent; i++) {
      const left = deadline - Date.now()
      if (left < 150) return
      node = this.getSel(node.parent) ?? (await this.fetch(node.parent, left))
    }
  }

  /** The place itself and its parents (nearest first), from what is known now. */
  places(workspaceId: string, bots: readonly Bot[]): { self: Place | null; parents: Place[] } {
    const toPlace = (n: Node): Place => {
      const slug = botSlugOf(n.path)
      return { path: n.path, gitRoot: n.gitRoot, name: n.name, botName: slug ? (bots.find((b) => b.slug === slug)?.name ?? null) : null }
    }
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
    for (const [key, n] of this.nodes) if (n.id === node.id) this.nodes.delete(key)
  }
}
