import { assert, test } from 'orca/testing'
import { codexEmailFromAuth, findLoginUrl } from './setup'

test('the sign-in link is found inside OSC 8 hyperlink codes', () => {
  const out =
    'Opening browser to sign in…\nIf the browser didn\'t open, visit:\n\x1b]8;;https://claude.ai/oauth/authorize?a=1&b=2\x07https://claude.ai/oauth/authorize?a=1&b=2\x1b]8;;\x07\nPaste code here if prompted > '
  assert.equal(findLoginUrl(out), 'https://claude.ai/oauth/authorize?a=1&b=2')
  assert.equal(findLoginUrl('nothing here'), null)
})

test('the Codex sign-in page is found too', async () => {
  const { findLoginUrl } = await import('./setup')
  const out = 'If your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?response_type=code&state=x\n'
  assert.equal(findLoginUrl(out), 'https://auth.openai.com/oauth/authorize?response_type=code&state=x')
})

// Q15: the account a Codex sign-in is for, from its auth.json.
const RELOGIN = '[setup/重新登入帳號] Codex 重新登入後比對登入的帳號'
const b64url = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const jwt = (payload: unknown) => `${b64url('{"alg":"RS256"}')}.${b64url(JSON.stringify(payload))}.c2lnbmF0dXJl`

test(`${RELOGIN} — codexEmailFromAuth 讀 tokens.id_token 的 email`, () => {
  assert.equal(codexEmailFromAuth(JSON.stringify({ tokens: { id_token: jwt({ email: 'client@example.com', sub: 'x' }) } })), 'client@example.com')
  assert.equal(
    codexEmailFromAuth(JSON.stringify({ tokens: { id_token: jwt({ 'https://api.openai.com/profile': { email: 'p@example.com' } }) } })),
    'p@example.com'
  )
})

for (const [name, text] of [
  ['壞 JSON', '{nope'],
  ['沒有 tokens', JSON.stringify({ OPENAI_API_KEY: 'sk-x' })],
  ['id_token 不是 JWT', JSON.stringify({ tokens: { id_token: 'not-a-jwt' } })],
  ['payload 不是 JSON', JSON.stringify({ tokens: { id_token: `a.${b64url('{oops')}.c` } })],
  ['payload 沒有 email', JSON.stringify({ tokens: { id_token: jwt({ sub: 'x' }) } })]
] as const) {
  test(`${RELOGIN} — codexEmailFromAuth 取不到時回 null：${name}`, () => {
    assert.equal(codexEmailFromAuth(text), null)
  })
}
