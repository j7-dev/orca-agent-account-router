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
