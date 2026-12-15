import { assert, test } from 'orca/testing'
import { shellWord, wrapCommand } from './command'

const CC = '/home/u/.local/bin/ccswap'

test('claude: a plain launch runs through ccswap as the account', () => {
  assert.equal(wrapCommand('claude', 'claude', CC, 'a@x.com'), `${CC} run a@x.com --`)
  assert.equal(wrapCommand('claude', 'claude --model opus "fix it"', CC, 'a@x.com'), `${CC} run a@x.com -- --model opus "fix it"`)
  assert.equal(wrapCommand('claude', '/usr/local/bin/claude -c', CC, 'a@x.com'), `${CC} run a@x.com -- -c`)
})

test('claude: an Orca command override of ccswap run gets the account set', () => {
  assert.equal(
    wrapCommand('claude', 'ccswap run -- --permission-mode bypassPermissions --model opus', CC, 'a@x.com'),
    'ccswap run a@x.com -- --permission-mode bypassPermissions --model opus'
  )
  assert.equal(wrapCommand('claude', 'ccswap run 2 -- --resume', CC, 'b@x.com'), 'ccswap run b@x.com -- --resume')
  assert.equal(wrapCommand('claude', '/opt/ccswap run', CC, 'b@x.com'), '/opt/ccswap run b@x.com --')
})

test('codex: runs through ccswap codex run, without an inherited CODEX_HOME', () => {
  assert.equal(wrapCommand('codex', 'codex', CC, 'c@x.com'), `env -u CODEX_HOME ${CC} codex run c@x.com --`)
  assert.equal(
    wrapCommand('codex', 'codex --yolo -m gpt-5 "do it"', CC, 'c@x.com'),
    `env -u CODEX_HOME ${CC} codex run c@x.com -- --yolo -m gpt-5 "do it"`
  )
  assert.equal(wrapCommand('codex', 'codex', CC, 'c@x.com', { posix: false }), `${CC} codex run c@x.com --`)
  assert.equal(wrapCommand('codex', 'ccswap codex run 1 -- --yolo', CC, 'c@x.com'), 'env -u CODEX_HOME ccswap codex run c@x.com -- --yolo')
  assert.equal(
    wrapCommand('codex', 'env -u CODEX_HOME ccswap codex run -- --yolo', CC, 'c@x.com'),
    'env -u CODEX_HOME ccswap codex run c@x.com -- --yolo'
  )
  // A claude-shaped command is not a codex launch.
  assert.equal(wrapCommand('codex', 'ccswap run -- x', CC, 'c@x.com'), null)
})

test('agy: the CLI under either name', () => {
  assert.equal(wrapCommand('agy', 'agy chat', CC, 'g@x.com'), `${CC} agy run g@x.com -- chat`)
  assert.equal(wrapCommand('agy', 'antigravity', CC, 'g@x.com'), `${CC} agy run g@x.com --`)
})

test('forms it does not understand are left alone', () => {
  assert.equal(wrapCommand('claude', 'FOO=1 claude', CC, 'a@x.com'), null)
  assert.equal(wrapCommand('claude', 'ds --model x', CC, 'a@x.com'), null)
  assert.equal(wrapCommand('claude', 'claudette', CC, 'a@x.com'), null)
  assert.equal(wrapCommand('claude', 'ccswap run 2 --resume', CC, 'a@x.com'), null)
  assert.equal(wrapCommand('codex', 'codexx', CC, 'a@x.com'), null)
})

test('paths and emails that need quoting are quoted', () => {
  assert.equal(shellWord('/a b/ccswap'), `'/a b/ccswap'`)
  assert.equal(shellWord("o'neil@x.com"), `'o'\\''neil@x.com'`)
  assert.equal(wrapCommand('claude', 'claude', '/a b/ccswap', 'a@x.com'), `'/a b/ccswap' run a@x.com --`)
})

test('Windows: double quotes, backslash paths kept as they are', () => {
  const cc = 'C:\\Users\\me\\.local\\bin\\ccswap.exe'
  assert.equal(shellWord(cc, false), cc)
  assert.equal(shellWord('C:\\Program Files\\ccswap.exe', false), '"C:\\Program Files\\ccswap.exe"')
  assert.equal(wrapCommand('claude', 'claude --model opus', cc, 'a@x.com', { posix: false }), `${cc} run a@x.com -- --model opus`)
  assert.equal(wrapCommand('claude', 'C:\\tools\\claude.exe -c', cc, 'a@x.com', { posix: false }), `${cc} run a@x.com -- -c`)
  assert.equal(wrapCommand('codex', 'codex.cmd', cc, 'a@x.com', { posix: false }), `${cc} codex run a@x.com --`)
})
