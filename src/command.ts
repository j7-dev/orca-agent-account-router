// Rewrites the command Orca is about to start an agent with, so it runs as a ccswap account:
//   claude ...  -> ccswap run <account> -- ...
//   codex ...   -> env -u CODEX_HOME ccswap codex run <account> -- ...
//   agy ...     -> ccswap agy run <account> -- ...   (only when ccswap has `agy run`)
// Pure, for the launch hook and the tests.
import type { Provider } from './providers'

/** Quotes a word for the shell when it needs it: POSIX single quotes, or Windows double quotes
 *  (cmd.exe and PowerShell both read those). */
export function shellWord(word: string, posix = true): string {
  if (!posix) return /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(word) ? word : `"${word.replace(/"/g, '""')}"`
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`
}

/** `<ccswap> [sub] run [acct] [--]` already in the command (an Orca "agent command" override). */
function ccswapRun(sub: string | null): RegExp {
  const s = sub ? `\\s+${sub}` : ''
  return new RegExp(`^(\\s*)((?:env\\s+-u\\s+\\S+\\s+)*)(\\S*?ccswap(?:\\.exe)?)${s}\\s+run(?:\\s+(?!--)\\S+)?(?:\\s+--(?=\\s|$)|\\s*$)`)
}

/** The CLI itself as the first word: `codex`, `/path/to/codex`, `codex.exe`. */
function firstWord(names: readonly string[]): RegExp {
  return new RegExp(`^(\\s*)(?:[^\\s=;&|\`$'"]*[\\\\/])?(?:${names.join('|')})(?:\\.exe|\\.cmd)?(?=\\s|$)`)
}

const FORMS: Record<Provider, { sub: string | null; names: readonly string[] }> = {
  claude: { sub: null, names: ['claude'] },
  codex: { sub: 'codex', names: ['codex'] },
  agy: { sub: 'agy', names: ['agy', 'antigravity'] }
}

export interface WrapOptions {
  /** POSIX shell utilities (`env -u`) are there: not on Windows. */
  posix: boolean
}

/**
 * The command to launch with instead, or null when it cannot be rewritten safely (env
 * assignments, other wrappers, pipelines, a CLI it does not know).
 */
export function wrapCommand(provider: Provider, command: string, ccswap: string, email: string, options: WrapOptions = { posix: true }): string | null {
  const acct = shellWord(email, options.posix)
  const { sub, names } = FORMS[provider]
  const subWord = sub ? ` ${sub}` : ''
  // `ccswap codex run` refuses an inherited CODEX_HOME (Orca's own Codex accounts set one).
  const envPrefix = provider === 'codex' && options.posix ? 'env -u CODEX_HOME ' : ''

  const run = ccswapRun(sub).exec(command)
  if (run) {
    const rest = command.slice(run[0].length)
    const env = run[2] || envPrefix
    return `${run[1]}${env}${run[3]}${subWord} run ${acct} --${rest}`
  }
  const cli = firstWord(names).exec(command)
  if (cli) {
    const rest = command.slice(cli[0].length)
    return `${cli[1]}${envPrefix}${shellWord(ccswap, options.posix)}${subWord} run ${acct} --${rest}`
  }
  return null
}
