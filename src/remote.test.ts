import { assert, test } from 'orca/testing'
import { findRemote, hostKind, hostLabel, localHosts, remoteAdvice, remoteHosts } from './remote'

test('hostKind: local and null are this machine; ssh and runtime are elsewhere', () => {
  assert.equal(hostKind(null), 'local')
  assert.equal(hostKind('local'), 'local')
  assert.equal(hostKind('ssh:devbox'), 'ssh')
  assert.equal(hostKind('runtime:abc'), 'runtime')
  assert.equal(hostKind('weird'), 'other')
  assert.equal(hostLabel('ssh:devbox'), 'SSH 主機 devbox')
  assert.equal(hostLabel('runtime:abc'), '遠端 Orca 主機')
})

test('remoteHosts keeps only workspaces on another host; findRemote matches by id or by path', () => {
  const rows = remoteHosts([
    { id: 'a', name: 'here', path: '/home/me/a', hostId: 'local' },
    { id: 'b', name: 'folder', path: '/home/me/b', hostId: null },
    { id: 'c', name: '行銷 bot', path: '/home/u/.orca/bots/seo', hostId: 'runtime:abc' },
    { id: 'repo::/srv/x', name: 'x', path: '/srv/x', hostId: 'ssh:devbox' }
  ])
  assert.deepEqual(rows.map((r) => r.workspaceId), ['c', 'repo::/srv/x'])
  assert.equal(findRemote(rows, 'c')?.kind, 'runtime')
  assert.equal(findRemote(rows, 'otherrepo::/home/u/.orca/bots/seo')?.workspaceId, 'c')
  assert.equal(findRemote(rows, '/srv/x')?.kind, 'ssh')
  assert.equal(findRemote(rows, 'a'), null)
  assert.match(remoteAdvice(rows[0]), /遠端 Orca 主機的 Orca 也安裝並核准 Agent Account Router/)
})

// Q10: a path suffix alone is not enough when this machine has a workspace at the same path.
const Q10 = '[routing/遠端workspace判定] 只靠路徑後綴命中時要再消歧'
const LISTED = [
  { id: 'c', name: '行銷 bot', path: '/home/u/.orca/bots/seo', hostId: 'runtime:abc' },
  { id: 'repo::/srv/x', name: 'x', path: '/srv/x', hostId: 'ssh:devbox' },
  { id: 'localrepo::/home/u/.orca/bots/seo', name: 'seo', path: '/home/u/.orca/bots/seo', hostId: 'local' }
]

for (const [id, found] of [
  ['localrepo::/home/u/.orca/bots/seo', null],
  ['other::/srv/x', null],
  ['repo::/srv/x', 'repo::/srv/x'],
  ['c', 'c']
] as const) {
  test(`${Q10} — 路徑相同但其實是本機的 workspace：${id} → ${found ?? '（無）'}`, () => {
    assert.equal(findRemote(remoteHosts(LISTED), id, localHosts(LISTED))?.workspaceId ?? null, found)
  })
}

test(`${Q10} — localHosts 只取 hostId 為 local 或空的列`, () => {
  const rows = [...LISTED, { id: 'f', name: '', path: '/home/u/notes', hostId: null }]
  assert.deepEqual(localHosts(rows), [
    { id: 'localrepo::/home/u/.orca/bots/seo', name: 'seo', path: '/home/u/.orca/bots/seo' },
    { id: 'f', name: null, path: '/home/u/notes' }
  ])
})

test(`${Q10} — 裸路徑查詢（ASM-7）：本機也有同路徑時判為本機，沒有時仍是遠端`, () => {
  const remote = remoteHosts(LISTED)
  const here = localHosts([...LISTED, { id: 'mine::/srv/x', name: 'x', path: '/srv/x', hostId: 'local' }])
  assert.equal(findRemote(remote, '/srv/x', here), null)
  assert.equal(findRemote(remote, '/srv/x', localHosts(LISTED))?.workspaceId, 'repo::/srv/x')
})
