import { assert, test } from 'orca/testing'
import {
  botSlugOf,
  BOTS_DIR,
  childEnv,
  ccswapRunSupport,
  findCli,
  findClaude,
  findCcswap,
  findOrcaCli,
  parseCcswapJson,
  readAccounts,
  readBots,
  readDeepseek,
  readMappings,
  run,
  useMachine
} from './system'
import { fakeMachine, linuxBox, winBox, type FakeMachine } from './testkit'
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

// ---------------------------------------------------------------- platform/偵測本機環境 (on the fake machine)

const GROUP = '[platform/偵測本機環境]'

/** Runs `fn` on `m` and always puts the previous machine back. */
async function on<T>(m: FakeMachine, fn: () => Promise<T> | T): Promise<T> {
  const restore = useMachine(m)
  try {
    return await fn()
  } finally {
    restore()
  }
}

test(`${GROUP} 都找不到 Orca CLI 時 Linux 再找其他 Orca 掛載的 AppImage — 從其他 AppImage 掛載點找到`, async () => {
  const m = fakeMachine({ platform: 'linux', bins: ['/tmp/.mount_OrcaAB12/resources/bin/orca-ide'] })
  assert.equal(await on(m, findOrcaCli), '/tmp/.mount_OrcaAB12/resources/bin/orca-ide')
  assert.equal(await on(fakeMachine({ platform: 'linux' }), findOrcaCli), null)
})

test(`${GROUP} 找指令時 PATH 之外再加 ~/.local/bin 等資料夾 — 沒有 PATH 也找得到`, async () => {
  for (const dir of ['/home/u/.local/bin', '/home/u/.cargo/bin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']) {
    const m = fakeMachine({ platform: 'linux', env: { HOME: '/home/u', PATH: '' }, bins: [`${dir}/ccswap`] })
    assert.equal(await on(m, () => findCli('ccswap')), `${dir}/ccswap`)
  }
})

test(`${GROUP} Windows 依序試 .exe、.cmd、無副檔名 — Windows 找到 ccswap.exe，.exe 優先於 .cmd`, async () => {
  const dir = 'C:\\Users\\me\\.local\\bin'
  const both = winBox({ ccswap: false, bins: [`${dir}\\ccswap.cmd`, `${dir}\\ccswap.exe`, `${dir}\\ccswap`] })
  assert.equal(await on(both, () => findCli('ccswap')), `${dir}\\ccswap.exe`)
  const cmd = winBox({ ccswap: false, bins: [`${dir}\\ccswap.cmd`, `${dir}\\ccswap`] })
  assert.equal(await on(cmd, () => findCli('ccswap')), `${dir}\\ccswap.cmd`)
  const bare = winBox({ ccswap: false, bins: [`${dir}\\ccswap`] })
  assert.equal(await on(bare, () => findCli('ccswap')), `${dir}\\ccswap`)
  assert.equal(await on(winBox(), () => findCcswap()), `${dir}\\ccswap.exe`)
})

test(`${GROUP} Windows 上 .cmd / .bat 經 cmd.exe 執行 — 執行 orca.cmd`, async () => {
  const cmd = 'C:\\Orca\\resources\\bin\\orca.cmd'
  const m = winBox({ env: { USERPROFILE: 'C:\\Users\\me', ComSpec: 'C:\\Windows\\System32\\cmd.exe', PATH: '' }, commands: [{ match: /^cmd \/d \/s \/c/, stdout: 'ok' }] })
  const r = await on(m, () => run(cmd, ['worktree', 'show', '--worktree', 'id:w1', '--json'], 2000))
  assert.equal(r.stdout, 'ok')
  assert.equal(m.calls[0].cmd, 'C:\\Windows\\System32\\cmd.exe')
  assert.deepEqual(m.calls[0].args, ['/d', '/s', '/c', `"${cmd} worktree show --worktree id:w1 --json"`])
  // A plain executable is started directly, not through cmd.exe.
  const m2 = winBox({ commands: [{ match: 'ccswap list --json', stdout: '{}' }] })
  await on(m2, () => run('C:\\Users\\me\\.local\\bin\\ccswap.exe', ['list', '--json'], 2000))
  assert.equal(m2.calls[0].cmd, 'C:\\Users\\me\\.local\\bin\\ccswap.exe')
})

test(`${GROUP} Claude Code 優先用原生安裝程式的最新版本，依數字排序 — 選最新的原生版本`, async () => {
  const dir = '/home/u/.local/share/claude/versions'
  const m = fakeMachine({ platform: 'linux', bins: [`${dir}/2.0.9`, `${dir}/2.0.10`, `${dir}/tmp`, '/usr/bin/claude'] })
  assert.equal(await on(m, findClaude), `${dir}/2.0.10`)
  // No native versions: the PATH's claude.
  assert.equal(await on(fakeMachine({ platform: 'linux', bins: ['/usr/bin/claude'] }), findClaude), '/usr/bin/claude')
  assert.equal(await on(fakeMachine({ platform: 'linux' }), findClaude), null)
})

test(`${GROUP} 子程序都帶 CLAUDE_ROUTER_INNER=1 與擴充後的 PATH — 子程序環境`, async () => {
  const m = linuxBox({ env: { HOME: '/home/u', PATH: '/custom/bin', KEEP: 'yes' } })
  const env: Record<string, string | undefined> = await on(m, () => childEnv({ EXTRA: '1' }))
  assert.equal(env.CLAUDE_ROUTER_INNER, '1')
  assert.equal(env.EXTRA, '1')
  assert.equal(env.KEEP, 'yes')
  const path = (env.PATH ?? '').split(':')
  assert.equal(path[0], '/custom/bin')
  assert.ok(['/home/u/.local/bin', '/usr/local/bin', '/usr/bin', '/bin'].every((d) => path.includes(d)))
  // What run() hands to the child.
  m.script({ match: 'ccswap list --json', stdout: '{}' })
  await on(m, () => run('/home/u/.local/bin/ccswap', ['list', '--json'], 2000))
  assert.equal(m.calls.at(-1)!.env?.CLAUDE_ROUTER_INNER, '1')
})

test(`${GROUP} 第一次 ccswap list 回來前 Claude 帳號先從 sequence.json 讀 — 從 sequence.json 讀帳號`, async () => {
  const seq = '{"activeAccountNumber":1,"accounts":{"1":{"email":"me@example.com"},"2":{"email":"work@example.com"}}}'
  const m = linuxBox({ sequence: false, files: { '/home/u/.local/share/claude-swap/sequence.json': seq } })
  const rows = await on(m, readAccounts)
  assert.deepEqual(rows.map((a) => [a.number, a.email, a.active]), [[1, 'me@example.com', true], [2, 'work@example.com', false]])
  assert.deepEqual(await on(linuxBox({ sequence: false, files: { '/home/u/.local/share/claude-swap/sequence.json': 'broken' } }), readAccounts), [])
  assert.deepEqual(await on(linuxBox({ sequence: false }), readAccounts), [])
})

test(`${GROUP} 解析 mappings.json，讀不到或格式錯誤時視為沒有綁定 — 略過壞掉的列`, async () => {
  const path = '/home/u/.local/share/claude-swap/mappings.json'
  const good = linuxBox({ files: { [path]: '{"mappings":{"/a":{"email":"a@x"},"/b":{},"/c":null}}' } })
  assert.deepEqual(await on(good, readMappings), [{ path: '/a', email: 'a@x' }])
  assert.deepEqual(await on(linuxBox({ files: { [path]: '{not json' } }), readMappings), [])
  assert.deepEqual(await on(linuxBox(), readMappings), [])
})

for (const [sub, hasRun, provider, supported] of [
  ['codex', true, 'codex', true],
  ['agy', false, 'agy', false]
] as const) {
  test(`${GROUP} 偵測 ccswap 能否對某 agent 指定單一程序的帳號 — ${sub} --help ${hasRun ? '有' : '沒有'} run`, async () => {
    const m = linuxBox({ runSupport: { codex: sub === 'codex' ? hasRun : true, agy: sub === 'agy' ? hasRun : false } })
    const support = await on(m, ccswapRunSupport)
    assert.equal(support[provider], supported)
    assert.equal(support.claude, true)
    assert.equal((await on(linuxBox({ ccswap: false }), ccswapRunSupport)).claude, false)
  })
}

test(`${GROUP} DeepSeek 規則檔一行一筆，# 之後是註解，空行略過，~ 展開為家目錄 — 解析規則檔`, async () => {
  const m = linuxBox({
    files: {
      '/home/u/.config/claude-router/deepseek-paths': '# head\n~/w  # note\n\n  /x \n',
      '/home/u/.config/claude-router/deepseek-bots': 'PM bot\n'
    }
  })
  assert.deepEqual(await on(m, readDeepseek), { paths: ['/home/u/w', '/x'], bots: ['PM bot'] })
  assert.deepEqual(await on(linuxBox(), readDeepseek), { paths: [], bots: [] })
})

test(`${GROUP} Orca bot 來自 ~/.orca/bots/<slug>/bot.json，依 slug 排序，壞掉用 slug，沒有 bot.json 略過 — 讀取 bot`, async () => {
  const dir = '/home/u/.orca/bots'
  const m = linuxBox({ files: { [`${dir}/ui/bot.json`]: '{broken', [`${dir}/pm/bot.json`]: '{"name":"PM bot"}', [`${dir}/tmp/notes.txt`]: 'x', [`${dir}/anon/bot.json`]: '{"name":""}' } })
  assert.deepEqual(await on(m, readBots), [
    { slug: 'anon', name: 'anon', path: `${dir}/anon` },
    { slug: 'pm', name: 'PM bot', path: `${dir}/pm` },
    { slug: 'ui', name: 'ui', path: `${dir}/ui` }
  ])
})
