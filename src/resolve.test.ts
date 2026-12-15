import { assert, test } from 'orca/testing'
import { deepseekFor, describe, matchMapping, parseMappings, parseRuleLines, resolveAccount, within } from './resolve'

const maps = [
  { path: '/home/u/DEV', email: 'a@x' },
  { path: '/home/u/DEV/client', email: 'b@x' },
  { path: '/home/u/.orca/bots/pm', email: 'c@x' }
]
const noRules = { paths: [], bots: [] }

test('within matches the folder itself and its children only', () => {
  assert.ok(within('/home/u/DEV', '/home/u/DEV'))
  assert.ok(within('/home/u/DEV/x/y', '/home/u/DEV/'))
  assert.ok(!within('/home/u/DEV2', '/home/u/DEV'))
})

test('the longest mapping wins, over the path or the main repo', () => {
  assert.equal(matchMapping(maps, ['/home/u/DEV/client/src'])?.email, 'b@x')
  assert.equal(matchMapping(maps, ['/home/u/DEV/other'])?.email, 'a@x')
  assert.equal(matchMapping(maps, ['/home/u/orca/workspaces/client/fish', '/home/u/DEV/client'])?.email, 'b@x')
  assert.equal(matchMapping(maps, ['/elsewhere', null]), null)
})

test('a worktree uses its main repo binding, and says so', () => {
  const r = resolveAccount({ path: '/home/u/orca/workspaces/client/fish', gitRoot: '/home/u/DEV/client' }, [], maps, noRules)
  assert.equal(r.source, 'project')
  assert.equal(r.email, 'b@x')
  assert.match(describe(r), /專案綁定/)
})

test('a folder bound itself is direct; one under a binding is ancestor', () => {
  assert.equal(resolveAccount({ path: '/home/u/DEV/client' }, [], maps, noRules).source, 'direct')
  assert.equal(resolveAccount({ path: '/home/u/DEV/zzz' }, [], maps, noRules).source, 'ancestor')
})

test('a dispatched worker with no binding of its own inherits the nearest bound parent', () => {
  const r = resolveAccount(
    { path: '/home/u/orca/workspaces/site/goby', gitRoot: '/srv/site' },
    [{ path: '/tmp/nothing' }, { path: '/home/u/.orca/bots/pm', name: 'PM bot' }],
    maps,
    noRules
  )
  assert.equal(r.source, 'inherited')
  assert.equal(r.email, 'c@x')
  assert.equal(r.via?.name, 'PM bot')
  assert.match(describe(r), /沿用上層 workspace「PM bot」/)
})

test('only three parents are looked at', () => {
  const far = [{ path: '/a' }, { path: '/b' }, { path: '/c' }, { path: '/home/u/DEV' }]
  assert.equal(resolveAccount({ path: '/z' }, far, maps, noRules).source, 'default')
})

test('the workspace own binding beats its parent', () => {
  const r = resolveAccount({ path: '/home/u/DEV/client/w' }, [{ path: '/home/u/.orca/bots/pm' }], maps, noRules)
  assert.equal(r.email, 'b@x')
})

test('DeepSeek rules come first, by path or by bot name, and are not inherited', () => {
  const rules = { paths: ['/home/u/DEV/client'], bots: ['PM bot'] }
  assert.equal(resolveAccount({ path: '/home/u/DEV/client/w' }, [], maps, rules).source, 'deepseek')
  assert.equal(deepseekFor({ path: '/home/u/.orca/bots/pm', botName: 'PM bot' }, rules), 'bot:PM bot')
  const child = resolveAccount({ path: '/w' }, [{ path: '/home/u/.orca/bots/pm', botName: 'PM bot' }], maps, rules)
  assert.equal(child.source, 'inherited')
})

test('no binding anywhere falls back to Orca', () => {
  const r = resolveAccount({ path: '/nowhere' }, [], maps, noRules)
  assert.equal(r.source, 'default')
  assert.equal(r.email, null)
})

test('rule files: comments, blanks and ~', () => {
  assert.deepEqual(parseRuleLines('# head\n~/w  # note\n\n  /x \n', '/home/u'), ['/home/u/w', '/x'])
})

test('mappings.json parsing skips bad rows', () => {
  assert.deepEqual(parseMappings({ mappings: { '/a': { email: 'a@x' }, '/b': {}, '/c': null } }), [{ path: '/a', email: 'a@x' }])
  assert.deepEqual(parseMappings(null), [])
})

test('Windows paths: either separator, any case, trailing separators', async () => {
  const { normPath, samePath, isAbsolutePath, within } = await import('./resolve')
  assert.equal(normPath('C:\\Users\\Me\\Work\\'), 'c:/users/me/work')
  assert.equal(normPath('C:\\'), 'c:/')
  assert.ok(samePath('C:\\Users\\me\\work', 'c:/users/ME/work/'))
  assert.ok(within('C:\\Users\\me\\work\\site', 'c:\\users\\me\\work'))
  assert.ok(within('D:\\x', 'D:\\'))
  assert.ok(!within('C:\\Users\\me\\workshop', 'C:\\Users\\me\\work'))
  assert.ok(isAbsolutePath('C:\\x') && isAbsolutePath('/x') && isAbsolutePath('\\\\server\\share'))
  assert.ok(!isAbsolutePath('x\\y') && !isAbsolutePath('relative/path'))
  // POSIX paths keep their case.
  assert.ok(!samePath('/Home/me', '/home/me'))
})

test('a lower-cased ccswap mapping on Windows still binds the bot folder', async () => {
  const { resolveAccount } = await import('./resolve')
  const r = resolveAccount(
    { path: 'C:\\Users\\user\\.orca\\bots\\jerry', name: 'Jerry' },
    [],
    [{ path: 'c:\\users\\user\\.orca\\bots\\jerry', email: 'a@x.com' }],
    { paths: [], bots: [] }
  )
  assert.equal(r.source, 'direct')
  assert.equal(r.email, 'a@x.com')
})

test('forgetting a workspace loaded from storage drops both of its keys', async () => {
  const { Topology } = await import('./topology')
  const t = new Topology(async () => null)
  const node = { id: 'w5', path: '/p', name: null, parent: null, gitRoot: null, at: 1 }
  // As storage gives them back: two separate copies under the selector and the id.
  t.load({ 'id:w5': { ...node }, w5: { ...node }, w6: { ...node, id: 'w6', path: '/q' } })
  t.forget('w5')
  assert.equal(t.get('w5'), undefined)
  assert.equal(t.get('id:w5'), undefined)
  assert.ok(t.get('w6'))
})
