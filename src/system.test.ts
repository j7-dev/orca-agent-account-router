import { assert, test } from 'orca/testing'
import { botSlugOf, BOTS_DIR, parseCcswapJson } from './system'
import { providerForAgent } from './providers'

test('ccswap list --json: accounts of every provider', () => {
  const json = JSON.stringify({
    claude: {
      accounts: [
        { number: 2, email: 'two@x.com', usageStatus: 'relogin_required', plan: { label: 'Ultra' } },
        { number: 1, email: 'one@x.com', usageStatus: 'ok', active: true, plan: { label: 'Max 5x' } },
        { number: 3, email: 'three@x.com', plan: null }
      ]
    },
    codex: { accounts: [{ number: 1, email: 'codex@x.com', planType: 'pro', active: true }, { email: 'no-number@x.com' }] },
    agy: { accounts: [], error: 'Native Antigravity switching requires macOS Keychain' }
  })
  const m = parseCcswapJson(json)!
  assert.deepEqual(m.claude.map((a) => a.email), ['one@x.com', 'two@x.com', 'three@x.com'])
  assert.deepEqual(m.claude[0], { number: 1, email: 'one@x.com', active: true, needsRelogin: false, plan: 'Max 5x' })
  assert.equal(m.claude[1].needsRelogin, true)
  assert.equal(m.claude[2].plan, null)
  assert.deepEqual(m.codex, [{ number: 1, email: 'codex@x.com', active: true, needsRelogin: false, plan: 'pro' }])
  assert.deepEqual(m.agy, [])
  assert.equal(parseCcswapJson('not json'), null)
})

test('Orca agent ids map to ccswap providers', () => {
  assert.equal(providerForAgent('claude'), 'claude')
  assert.equal(providerForAgent('codex'), 'codex')
  assert.equal(providerForAgent('antigravity'), 'agy')
  assert.equal(providerForAgent('opencode'), null)
  assert.equal(providerForAgent('cursor'), null)
})

test('bot slug from a path under ~/.orca/bots', () => {
  assert.equal(botSlugOf(`${BOTS_DIR}/pm/projects/x`), 'pm')
  assert.equal(botSlugOf('/elsewhere/pm'), null)
})

test('the Orca CLI is looked for next to the running Orca, then where Orca registers it', async () => {
  const { orcaCliCandidates } = await import('./system')
  const { join } = await import('node:path')
  const win = orcaCliCandidates('win32', '/apps/Orca/Orca.exe', { USERPROFILE: '/u', LOCALAPPDATA: '/u/AppData/Local' })
  assert.equal(win[0], join('/apps/Orca', 'resources', 'bin', 'orca.cmd'))
  assert.ok(win.includes(join('/u/AppData/Local', 'Programs', 'Orca', 'resources', 'bin', 'orca.cmd')))
  const mac = orcaCliCandidates('darwin', '/Applications/Orca.app/Contents/MacOS/Orca', { HOME: '/u' })
  assert.equal(mac[0], join('/Applications/Orca.app/Contents/MacOS', '..', 'Resources', 'bin', 'orca'))
  const linux = orcaCliCandidates('linux', '/tmp/.mount_OrcaX/orca-ide', { HOME: '/u', ORCA_CLI_COMMAND: '/x/orca-ide' })
  assert.deepEqual(linux.slice(0, 2), ['/x/orca-ide', join('/tmp/.mount_OrcaX', 'resources', 'bin', 'orca-ide')])
  // Never the GNOME screen reader's plain `orca` on Linux.
  assert.ok(!linux.some((p) => p.endsWith('/orca') && !p.includes('linux-orca-cli-shim')))
})

test("ccswap's data folder per platform, as ccswap picks it", async () => {
  const { ccswapDataDir } = await import('./system')
  const { join } = await import('node:path')
  assert.equal(ccswapDataDir('linux', {}, '/h'), join('/h', '.local', 'share', 'claude-swap'))
  assert.equal(ccswapDataDir('linux', { XDG_DATA_HOME: '/data' }, '/h'), join('/data', 'claude-swap'))
  assert.equal(ccswapDataDir('linux', { XDG_DATA_HOME: '~/d' }, '/h'), join('/h/d', 'claude-swap'))
  assert.equal(ccswapDataDir('linux', { XDG_DATA_HOME: 'relative' }, '/h'), join('/h', '.local', 'share', 'claude-swap'))
  assert.equal(ccswapDataDir('win32', {}, '/h'), join('/h', '.claude-swap-backup'))
  assert.equal(ccswapDataDir('darwin', {}, '/h'), join('/h', '.claude-swap-backup'))
})
