// The agents ccswap manages accounts for, and how Orca names them.

export type Provider = 'claude' | 'codex' | 'agy'

export interface ProviderDef {
  id: Provider
  label: string
  /** The CLI Orca starts for it. */
  cli: string
}

export const PROVIDERS: readonly ProviderDef[] = [
  { id: 'claude', label: 'Claude Code', cli: 'claude' },
  { id: 'codex', label: 'Codex', cli: 'codex' },
  { id: 'agy', label: 'Antigravity', cli: 'agy' }
]

export const isProvider = (v: unknown): v is Provider => v === 'claude' || v === 'codex' || v === 'agy'

/** Orca's agent id (`claude`, `codex`, `antigravity`, ...) to the ccswap provider, if any. */
export function providerForAgent(agent: string): Provider | null {
  const a = agent.toLowerCase()
  if (a.includes('claude')) return 'claude'
  if (a.includes('codex')) return 'codex'
  if (a.includes('antigravity') || a === 'agy') return 'agy'
  return null
}

export const providerLabel = (p: Provider) => PROVIDERS.find((d) => d.id === p)?.label ?? p
