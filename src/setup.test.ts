import { assert, test } from 'orca/testing'
import { findLoginUrl } from './setup'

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
