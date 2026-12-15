// 1-D: the install job (src/setup.ts Setup.install), as it behaves today (characterization of the
// non-pending Rules in setup/安裝並設定ccswap.feature). The fake machine plays every tool; nothing
// is installed and nothing runs here.
import { afterEach, assert, test } from 'orca/testing'
import { findCcswap, useMachine } from './system'
import { Setup } from './setup'
import { fakeMachine, linuxBox, winBox, type FakeMachine, type Script } from './testkit'

let restore: (() => void) | undefined
afterEach(() => restore?.())

const GROUP = '[setup/安裝並設定ccswap]'
const UV_SH = 'sh -c curl -LsSf https://astral.sh/uv/install.sh | sh'

/** Puts `bin` on the fake machine when the script runs, as a real install would. */
const installs = (m: FakeMachine, match: string | RegExp, ...bin: string[]): Script => ({ match, respond: () => void bin.forEach((b) => m.bins.add(b)) })

async function install(m: FakeMachine): Promise<{ setup: Setup; steps: string[] }> {
  restore = useMachine(m)
  const setup = new Setup(() => {})
  await setup.install()
  return { setup, steps: m.calls.map((c) => c.line) }
}

const BIN = '/home/u/.local/bin'

for (const [name, tools, steps] of [
  ['uv', ['uv'], ['uv tool install ccswap']],
  ['pipx', ['pipx', 'curl'], ['pipx install ccswap']],
  ['curl', ['curl'], [UV_SH, 'uv tool install ccswap']],
  ['wget on macOS', ['wget'], ['sh -c wget -qO- https://astral.sh/uv/install.sh | sh', 'uv tool install ccswap']]
] as const) {
  test(`${GROUP} 安裝順序依現有工具選擇 — ${name}`, async () => {
    const darwin = name.includes('macOS')
    const home = darwin ? '/Users/me' : '/home/u'
    const bin = `${home}/.local/bin`
    const has = (t: string) => (tools as readonly string[]).includes(t)
    const bins = ['uv', 'pipx'].filter(has).map((t) => `${bin}/${t}`).concat(['curl', 'wget'].filter(has).map((t) => `/usr/bin/${t}`))
    const m = fakeMachine({ platform: darwin ? 'darwin' : 'linux', home, bins })
    m.script(installs(m, 'pipx install ccswap', `${bin}/ccswap`))
    m.script(installs(m, 'uv tool install ccswap', `${bin}/ccswap`))
    m.script(installs(m, /^sh -c (curl|wget) .*install\.sh \| sh$/, `${bin}/uv`))
    const r = await install(m)
    assert.deepEqual(r.steps, steps)
    assert.equal(r.setup.view?.status, 'done')
    assert.deepEqual(m.unexpected, [])
  })
}

test(`${GROUP} 安裝順序 — Windows 用 powershell 裝 uv 再 uv tool install`, async () => {
  const m = winBox({ ccswap: false, claude: false })
  const bin = 'C:\\Users\\me\\.local\\bin'
  m.script(installs(m, 'uv tool install ccswap', `${bin}\\ccswap.exe`))
  m.script(installs(m, /^powershell /, `${bin}\\uv.exe`))
  const r = await install(m)
  assert.deepEqual(r.steps, ['powershell -NoProfile -ExecutionPolicy ByPass -c irm https://astral.sh/uv/install.ps1 | iex', 'uv tool install ccswap'])
  assert.equal(r.setup.view?.status, 'done')
  assert.deepEqual(m.unexpected, [])
})

test(`${GROUP} 安裝順序 — pipx 安裝失敗時改用 uv 官方安裝程式`, async () => {
  const m = linuxBox({ ccswap: false, claude: false, bins: [`${BIN}/pipx`, '/usr/bin/curl'] })
  m.script({ match: 'pipx install ccswap', code: 1, stderr: 'no' })
  m.script(installs(m, 'uv tool install ccswap', `${BIN}/ccswap`))
  m.script(installs(m, /^sh -c curl /, `${BIN}/uv`))
  const r = await install(m)
  assert.deepEqual(r.steps, ['pipx install ccswap', UV_SH, 'uv tool install ccswap'])
  assert.equal(r.setup.view?.status, 'done')
  assert.deepEqual(m.unexpected, [])
})

test(`${GROUP} uv tool install 回報 already installed 視為成功`, async () => {
  const m = linuxBox({ ccswap: false, claude: false, bins: [`${BIN}/uv`] })
  m.script({ match: 'uv tool install ccswap', code: 1, stdout: 'ccswap is already installed', respond: () => void m.bins.add(`${BIN}/ccswap`) })
  const r = await install(m)
  assert.equal(r.setup.view?.status, 'done')
  assert.deepEqual(m.unexpected, [])
})

test(`${GROUP} 裝好後仍找不到 ccswap 時問 uv tool dir --bin — 自訂 UV_TOOL_BIN_DIR`, async () => {
  const m = linuxBox({ ccswap: false, claude: false, bins: [`${BIN}/uv`] })
  m.script(installs(m, 'uv tool install ccswap', '/opt/uvbin/ccswap'))
  m.script({ match: 'uv tool dir --bin', stdout: '/opt/uvbin\n' })
  const r = await install(m)
  assert.deepEqual(r.steps, ['uv tool install ccswap', 'uv tool dir --bin'])
  assert.equal(findCcswap(), '/opt/uvbin/ccswap')
  assert.equal(r.setup.view?.status, 'done')
  assert.deepEqual(m.unexpected, [])
})

for (const [name, make, message] of [
  ['沒有 uv、pipx、curl、wget', () => linuxBox({ ccswap: false, claude: false }), '找不到 uv，也無法自動安裝（需要 curl 或 wget）'],
  [
    'uv tool install ccswap 失敗',
    () => {
      const m = linuxBox({ ccswap: false, claude: false, bins: [`${BIN}/uv`] })
      m.script({ match: 'uv tool install ccswap', code: 1, stderr: 'network down' })
      return m
    },
    'uv tool install ccswap 失敗'
  ],
  [
    '安裝指令成功但仍找不到 ccswap',
    () => {
      const m = linuxBox({ ccswap: false, claude: false, bins: [`${BIN}/uv`] })
      m.script({ match: 'uv tool install ccswap' })
      m.script({ match: 'uv tool dir --bin', stdout: '/nowhere\n' })
      return m
    },
    '安裝 ccswap 失敗，請看下方紀錄'
  ]
] as const) {
  test(`${GROUP} 安裝失敗時工作標示失敗並保留紀錄 — ${name}`, async () => {
    const m = make()
    const r = await install(m)
    assert.equal(r.setup.view?.status, 'failed')
    assert.equal(r.setup.view?.message, message)
    assert.deepEqual(m.unexpected, [])
  })
}

for (const [name, claude, scripts, status, message] of [
  ['找不到 Claude Code', false, [], 'done', 'ccswap 已安裝；找不到 Claude Code，裝好 Claude Code 後再按「新增帳號」'],
  ['未登入', { loggedIn: false }, [], 'done', 'ccswap 已安裝；Claude Code 還沒登入，按「新增帳號」登入第一個帳號'],
  ['已登入 me@example.com', { loggedIn: true, email: 'me@example.com' }, [{ match: 'ccswap add' }], 'done', '完成：ccswap 已安裝，me@example.com 已加入'],
  ['已登入但 ccswap add 失敗', { loggedIn: true, email: 'me@example.com' }, [{ match: 'ccswap add', code: 1, stderr: 'boom' }], 'failed', 'ccswap add 失敗：boom']
] as const) {
  test(`${GROUP} 有 ccswap 後匯入 Claude Code 目前的登入 — ${name}`, async () => {
    const m = linuxBox({ claude, commands: [...scripts] })
    const r = await install(m)
    assert.deepEqual({ status: r.setup.view?.status, message: r.setup.view?.message }, { status, message })
    assert.ok(!m.calls.some((c) => c.line.startsWith('ccswap codex')), '此工作不匯入 Codex')
    assert.deepEqual(m.unexpected, [])
  })
}

test(`${GROUP} 工作紀錄去掉終端機跳脫碼與空行，只保留最後 40 行 — 45 行輸出`, async () => {
  const m = linuxBox({ ccswap: false, claude: false, bins: [`${BIN}/uv`] })
  const out = Array.from({ length: 45 }, (_, i) => `\x1b[32mline ${i + 1}\x1b[0m\n\n`).join('')
  m.script({ match: 'uv tool install ccswap', stdout: out, respond: () => void m.bins.add(`${BIN}/ccswap`) })
  const r = await install(m)
  const log = r.setup.view!.log
  assert.equal(log.length, 40)
  assert.equal(log.at(-1), 'line 45')
  assert.equal(log[0], 'line 6')
  assert.ok(log.every((l) => l && !l.includes('\x1b')))
})
