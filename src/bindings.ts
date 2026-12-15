// Directory -> account bindings for every provider.
//  - Claude: ccswap's own mappings (`ccswap map` / `ccswap unmap`, mappings.json), so a router
//    script and `ccswap run` in a terminal see the same bindings.
//  - Codex, Antigravity: ccswap has no directory mappings for them, so the plugin keeps them in
//    its own storage.
import type { StorageApi } from 'orca/host'
import { samePath, type Mapping } from './resolve'
import type { Provider } from './providers'
import { bind as ccswapMap, readMappings, unbind as ccswapUnmap } from './system'

const KEY = 'bindings'
type Stored = Partial<Record<Exclude<Provider, 'claude'>, Record<string, string>>>

export class Bindings {
  private stored: Stored = {}
  private claude: Mapping[] = []

  constructor(private readonly storage: StorageApi) {}

  async load(): Promise<void> {
    const [claude, stored] = await Promise.all([readMappings(), this.storage.get(KEY).catch(() => null)])
    this.claude = claude
    this.stored = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Stored) : {}
  }

  /** Re-reads only mappings.json: cheap, and a `ccswap map` made outside Orca counts at once. */
  async reloadClaude(): Promise<void> {
    this.claude = await readMappings().catch(() => this.claude)
  }

  get(provider: Provider): Mapping[] {
    if (provider === 'claude') return this.claude
    return Object.entries(this.stored[provider] ?? {})
      .filter(([, email]) => typeof email === 'string')
      .map(([path, email]) => ({ path, email }))
  }

  async bind(provider: Provider, path: string, email: string): Promise<void> {
    if (provider === 'claude') {
      await ccswapMap(path, email)
      await this.reloadClaude()
      return
    }
    this.stored = { ...this.stored, [provider]: { ...(this.stored[provider] ?? {}), [path]: email } }
    await this.storage.set(KEY, this.stored)
  }

  /** Unbinding a path that has no binding succeeds and changes nothing. The binding is found by
   *  normalized path (`C:\Work` and `c:/work` are one folder on Windows) and removed under the
   *  spelling it was stored with. */
  async unbind(provider: Provider, path: string): Promise<void> {
    if (provider === 'claude') await this.reloadClaude()
    const hit = this.get(provider).find((m) => samePath(m.path, path))
    if (!hit) return
    if (provider === 'claude') {
      await ccswapUnmap(hit.path)
      await this.reloadClaude()
      return
    }
    const next = { ...(this.stored[provider] ?? {}) }
    delete next[hit.path]
    this.stored = { ...this.stored, [provider]: next }
    await this.storage.set(KEY, this.stored)
  }
}
