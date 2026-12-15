// `orca plugin check` renders the panel once per scenario.
import { defineCheck } from 'orca/testing'
import { fresh, onBot, onRemote, sample, signingIn, staleAccount, unfocused } from './fixtures'

const answer = (s: typeof sample) => ({ 'state.get': s, bind: s, unbind: s, refresh: s, 'setup.install': s, 'account.add': s, 'account.importAgy': s })

export default defineCheck({
  bound: { requests: answer(sample), results: { 'workspace.readContext': null } },
  'first run': { requests: answer(fresh), results: { 'workspace.readContext': null } },
  'signing in': { requests: answer(signingIn), results: { 'workspace.readContext': null } },
  'remote workspace': { requests: answer(onRemote), results: { 'workspace.readContext': null } },
  'stale account': { requests: answer(staleAccount), results: { 'workspace.readContext': null } },
  'no focused workspace': { requests: answer(unfocused), results: { 'workspace.readContext': null } },
  'bot workspace': { requests: answer(onBot), results: { 'workspace.readContext': null } }
})
