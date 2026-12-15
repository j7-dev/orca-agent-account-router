import { assert, test } from 'orca/testing'
import { findRemote, hostKind, hostLabel, remoteAdvice, remoteHosts } from './remote'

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
    { id: 'c', name: '甄簡單行銷', path: '/home/j7/.orca/bots/seo', hostId: 'runtime:abc' },
    { id: 'repo::/srv/x', name: 'x', path: '/srv/x', hostId: 'ssh:devbox' }
  ])
  assert.deepEqual(rows.map((r) => r.workspaceId), ['c', 'repo::/srv/x'])
  assert.equal(findRemote(rows, 'c')?.kind, 'runtime')
  assert.equal(findRemote(rows, 'otherrepo::/home/j7/.orca/bots/seo')?.workspaceId, 'c')
  assert.equal(findRemote(rows, '/srv/x')?.kind, 'ssh')
  assert.equal(findRemote(rows, 'a'), null)
  assert.match(remoteAdvice(rows[0]), /遠端 Orca 主機的 Orca 也安裝並核准 Agent Account Router/)
})
